// SPDX-License-Identifier: SUL-1.0
/**
 * C70 K (design T4, criterion AC-264): the body of `prepare-dispatch.mjs critic-round prepare|close`, one Critic round per runner.
 *
 * prepare: runs the existing `critic` preparation unchanged (its `commit-required` stop included), fills the briefing slots and the admit request from flags,
 *   admits in process through the finalizer's own CLI, records the round (`scratch/critic-briefing/<folder>/round.json`, so a re-run reuses its packet id) and prints one
 *   spawn instruction per briefing entry. close: collects the verdict (lib/critic-round.mjs), writes it where the request names it and finalizes through the finalizer's own
 *   CLI; it prints the lineage paths and NEVER stages (unless --stage is passed), commits, signs or approves. Nothing printed here is a claim about the review: paths and arguments only.
 * The host functions of prepare-dispatch.mjs arrive as `host`, so this module imports nothing from it (no cycle). This module is not in the closure of the preflight (GST33).
 */
import { spawnSync as nodeSpawn } from "node:child_process";
import * as nodeFs from "node:fs";
import { dirname, join, posix, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { CODEX_T1_ASSURANCE_BY_ADAPTER, CRITIC_FILL_VOCABULARY, fillCriticBriefing } from "../lib/critic-briefing-build.mjs";
import { criticRunnerFromEnv } from "../lib/critic-route-assurance.mjs";
import { addCriticReviewLineage, criticDeltaCandidate } from "../lib/feature-package-registration.mjs";
import { acquireRoundLock, admitOutcome, collectRoundVerdict, CRITIC_ROUND_SCHEMA, deriveAutoRoundInputs, isReusableRoundPacket, readRoundState, reboundRequestRoute, releaseRoundPacket, roundCloseCommand, salvageCapturedReturn, writeRoundState } from "../lib/critic-round.mjs";
import { isDirectInvocation } from "../lib/entrypoint.mjs";
import { SLICE_QUEUE_MAX_BYTES, validateSliceQueue } from "../lib/slice-queue.mjs";
import { readSliceQueueSource, sliceQueueLocation } from "../lib/slice-queue-location.mjs";
import { SAFE_ID, admitRequestPlaceholderPaths } from "../lib/session-critic-finalizer-read.mjs";
import { shouldAutoProduceR1FullVerify } from "../lib/critic-dispatch-preflight-cli-support.mjs";
import { reviewAdmissionTaskIds } from "./critic-dispatch-preflight.mjs";
import { evaluateRepositoryCriticSkipCoverage } from "./check-critic-skip-coverage.mjs";
import { deriveCriticAddenda, git as closeGit, stateSnapshot } from "./close-coordinator-support.mjs";
import { runCriticSplitMergeForRound } from "./critic-split-merge.mjs";
import { recordedRoundOutcome, runSessionCriticFinalizerCli } from "./session-critic-finalizer.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const VERB = "critic-round";
const AGENT_TYPES = ["critic", "critic-high-risk", "default"];
const LABEL = /^[a-z0-9][a-z0-9._-]{0,40}$/u;
const PREPARE_LOCK_FOLDER = "prepare-lock";
const CODE_PREFIX =/^[A-Z][A-Z0-9]*(?:-[A-Z0-9]+)+: /u;
/** C72 W2-K1: the refusals of the collect step whose cause is a Source return that was never issued; the recovery mode of close replays the Critic's captured final message for exactly these. */
const RECOVERABLE_COLLECT = new Set(["CRR-NO-RECORD", "CSM-PACKET-NO-RECORDS", "CSM-CHILD-MISSING", "CSM-CHILD-PENDING"]);

/** GF16-12: Complete, copyable usage examples for critic-round prepare (--auto and explicit flags). */
export const CRITIC_ROUND_PREPARE_EXAMPLE = "node <plugin-root>/scripts/critic-round-cli.mjs prepare --root . --auto --model-id claude-sonnet-4-6";
export const CRITIC_ROUND_HELP = `Usage:
  node <plugin-root>/scripts/critic-round-cli.mjs prepare --root <root> [--auto] [--spec <path>] [--base <ref>] [--candidate <full commit id>] --model-id <id> [--effort <effort>] [--route-id <id> --adapter <id> --provider <id> | --agent-type <type> on Codex] [--task-id <id>] [--evidence <path>]... [--allow-missing-verify] [--delta [--delta-input <path>] [--commit] [--confirm-full-round]] [--label <name> -- <check command>]
  node <plugin-root>/scripts/critic-round-cli.mjs close --root <root> --folder <folder> [--message-file <path> (Codex only; omit on Claude/Antigravity)] [--allow-caller-authored-fallback] [--stage] [--release]

--auto derives missing --spec, --base, --candidate, --task-id, existing Verify evidence paths, runner route defaults, and delta input shape from the active feature package.

Example (auto-derived):
  ${CRITIC_ROUND_PREPARE_EXAMPLE}

Example (explicit):
  node <plugin-root>/scripts/critic-round-cli.mjs prepare --root . --spec specs/feat-x/spec.md --base <base-sha> --candidate <head-sha> --task-id feat-x-r1 --evidence specs/feat-x/evidence/verify.json --model-id claude-sonnet-4-6 --effort high --route-id session-critic --adapter session-functional-equivalent --provider anthropic
`;

const isVerifyProgressObj = (value) => value !== null && typeof value === "object" && value.schema === "pipeline.verify-progress.v1";

/** Extracts the last non-progress JSON object printed by a child step (supports multi-line JSON and skips `pipeline.verify-progress.v1` NDJSON events). */
export const lastJson = (text) => {
  const trimmed = String(text ?? "").trim();
  if (trimmed === "") return null;
  try {
    const parsed = JSON.parse(trimmed);
    return isVerifyProgressObj(parsed) ? null : parsed;
  } catch { /* a step may print lines before its result */ }
  const lines = trimmed.split(/\r?\n/u);
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    if (!lines[i].startsWith("{")) continue;
    try {
      const parsed = JSON.parse(lines[i]);
      if (!isVerifyProgressObj(parsed)) return parsed;
    } catch { /* may be multi-line JSON */ }
    try {
      const parsed = JSON.parse(lines.slice(i).join("\n"));
      if (!isVerifyProgressObj(parsed)) return parsed;
    } catch { /* scan upward */ }
  }
  return null;
};

/** C115 (AGY114): strip non-failing `pipeline.verify-progress.v1` lines from child raw output so `PREP-VERIFY-FAILED` surfaces the failing suite and stderr instead of truncating inside `started` events. */
export const stripVerifyProgressRaw = (raw) => {
  const text = String(raw ?? "").trim();
  if (text === "" || !text.includes('"pipeline.verify-progress.v1"')) return text;
  const kept = [];
  const failedSuites = [];
  for (const line of text.split(/\r?\n/u)) {
    const trimmed = line.trim();
    if (trimmed.startsWith("{") && trimmed.includes('"pipeline.verify-progress.v1"')) {
      try {
        const ev = JSON.parse(trimmed);
        if (isVerifyProgressObj(ev)) {
          if (ev.state === "failed" || ev.state === "error" || (typeof ev.exitCode === "number" && ev.exitCode !== 0)) {
            failedSuites.push(`${ev.suite ?? "suite"} (${ev.state ?? `exit ${ev.exitCode}`})`);
          }
          continue;
        }
      } catch { /* fall through and keep */ }
    }
    if (trimmed !== "") kept.push(line);
  }
  const summary = failedSuites.length > 0 ? `Failed verify suite(s): ${failedSuites.join(", ")}. ` : "";
  const body = kept.join("\n").trim();
  return `${summary}${body}`.trim() || text;
};

/** The file functions of the injected `deps` (tests keep the round in memory); the real ones otherwise. */
const fsOf = (deps) => ({ existsSync: deps.exists ?? nodeFs.existsSync, readFileSync: deps.readFile ?? nodeFs.readFileSync, mkdirSync: deps.mkdir ?? nodeFs.mkdirSync, writeFileSync: deps.writeFile ?? nodeFs.writeFileSync, readdirSync: deps.readdir ?? nodeFs.readdirSync, ...(deps.writeFile === undefined && deps.mkdir === undefined ? { renameSync: nodeFs.renameSync } : {}) });
const refuse = (host, step, sub, code, reason, repair = host.usageRepair(`${VERB} ${sub}`)) => host.stopped(VERB, step, { code, reason, repair }, code);
const argumentRefusal = (host, sub, reason) => refuse(
  host,
  "arguments",
  sub,
  "PREP-ARGUMENT",
  reason,
  sub === "prepare" ? `${host.usageRepair(`${VERB} ${sub}`)} ; Example: ${CRITIC_ROUND_PREPARE_EXAMPLE}` : host.usageRepair(`${VERB} ${sub}`),
);

function validatePrepareFlags(options, runner, host) {
  const { modelId, effort, sessionLabel, agentType, routeId, adapter, provider } = options;
  if (!["claude", "codex", "antigravity"].includes(runner)) return argumentRefusal(host, "prepare", `the runner cannot be told from the environment (got ${runner}); run this verb inside a Claude, Codex or Antigravity session`);
  const missing = [["--model-id", modelId], ["--effort", effort], ...(runner === "codex" ? [["--agent-type", agentType]] : [["--route-id", routeId], ["--adapter", adapter], ["--provider", provider]])].filter(([, value]) => value === undefined).map(([flag]) => flag);
  if (missing.length > 0) return argumentRefusal(host, "prepare", `${missing.join(", ")} ${missing.length === 1 ? "is" : "are"} required on ${runner}`);
  if (!CRITIC_FILL_VOCABULARY.MODEL_ID(modelId)) return argumentRefusal(host, "prepare", "--model-id takes one concrete model id (letters, digits, dot, underscore and hyphen), never the word inherit (on Antigravity, pass your own concrete session model id, e.g. gemini-4-neon-medium)");
  if (!CRITIC_FILL_VOCABULARY.EFFORT(effort)) return argumentRefusal(host, "prepare", "--effort takes one of low, medium, high, xhigh, max");
  if (sessionLabel !== undefined && !LABEL.test(sessionLabel)) return argumentRefusal(host, "prepare", "--session-label takes lower-case letters, digits, dot, underscore and hyphen");
  if (agentType !== undefined && (runner !== "codex" || !AGENT_TYPES.includes(agentType))) return argumentRefusal(host, "prepare", `--agent-type is the Codex spawn_agent type, one of ${AGENT_TYPES.join(", ")}`);
  return null;
}

const roundFlags = (options) => [["--effort", options.effort], ["--session-label", options.sessionLabel], ["--agent-type", options.agentType], ["--route-id", options.routeId], ["--adapter", options.adapter], ["--provider", options.provider]]
  .flatMap(([flag, value]) => (value === undefined ? [] : [flag, value])).concat(options.confirmFullRound === true ? ["--confirm-full-round"] : []); // C75-B R-1: the identical rerun keeps the confirmation

/** The `critic` preparation's own rerun, rewritten so that the identical command after the evidence commit is this verb (every flag kept, the check command last). */
function rerunAsRound(prepared, options, host) {
  const argv = host.criticArgv(options).slice(1);
  const at = argv.indexOf("--");
  return { ...prepared, verb: VERB, rerun: { ...prepared.rerun, argv: [host.SELF, VERB, "prepare", ...(at < 0 ? argv : argv.slice(0, at)), ...roundFlags(options), ...(at < 0 ? [] : argv.slice(at))] } };
}

const shellWord = (value) => (/^[A-Za-z0-9_@%+=:,./-]+$/u.test(String(value)) ? String(value) : JSON.stringify(String(value)));
const commandLine = (argv) => ["node", ...argv.map(shellWord)].join(" ");

/**
 * C73 S4b (3): the whole route in ONE ordered list, additive to `status` and `rerun`. A commit-required stop lists the commit (the exact paths and the one command the preparation derived, or its explicit
 * steps) and then the identical prepare. This verb never commits: the owned commit route (`commit-pipeline-owned.mjs --agent`) is already what the preparation names where it covers exactly those paths, and a
 * commit made by the preparation itself would be a new authority of a verb that has none (see the notes of the slice).
 */
function commitNextActions(prepared, rerunCommand) {
  const commit = prepared.commit ?? {};
  return [{ order: 1, step: "commit", paths: prepared.commitPaths, ...(commit.route === "owned-commit" && Array.isArray(commit.argv) ? { command: commandLine(commit.argv) } : { steps: commit.steps ?? [] }),
    note: "commit exactly these paths in one evidence-only commit (git add -f -- <paths> when one is ignored); nothing else first" }, { order: 2, step: "prepare", command: rerunCommand, note: "the identical command, now with the evidence committed" }];
}

/** The route of a stop for want of evidence, listed whole before the first step is taken: the evidence run stops at commit-required, which then names the exact paths. */
function evidenceNextActions(options, host, { isDelta = false } = {}) {
  const argv = host.criticArgv(options).slice(1);
  const at = argv.indexOf("--");
  const prepare = commandLine([host.SELF, VERB, "prepare", ...(at < 0 ? argv : argv.slice(0, at)), ...roundFlags(options)]);
  const first = isDelta
    ? `${prepare} --delta --delta-input <scratch/delta-input.json> --label <evidence name> --commit -- <the check command>`
    : `${prepare} --label <evidence name> -- <the check command>`;
  return [{ order: 1, step: "evidence", command: first, note: isDelta ? "produces the delta request and diagnostic evidence of the exact candidate (with the required guardrails derived from --base) and registers them for the delta Critic round" : "produces the diagnostic evidence of the exact candidate (with the required guardrails derived from --base) and registers it" },
    { order: 2, step: "commit", note: isDelta ? "if --commit is omitted or stops with commit-required, commit the exact named paths before rerunning" : "that run stops with commit-required and names the exact paths and the one commit command; run it" },
    { order: 3, step: "prepare", command: first, note: "the identical command of step 1 again: with its evidence committed it passes the evidence on and admits the round" }];
}

const setIfOpen = (target, key, value) => { if (admitRequestPlaceholderPaths({ [key]: target[key] }).length > 0) target[key] = value; };

function latestMatchingTaskId({ root, baseCommit, candidateCommit, candidateIds, fs, spawn }) {
  if (!Array.isArray(candidateIds) || candidateIds.length === 0) return null;
  if (candidateIds.length === 1) return candidateIds[0];
  if (typeof baseCommit === "string" && /^[0-9a-f]{40}$/u.test(candidateCommit ?? "")) {
    try {
      const rev = (spawn ?? nodeSpawn)("git", ["-C", root, "rev-list", `${baseCommit}..${candidateCommit}`], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
      if (rev?.status === 0) {
        const rank = new Map(String(rev.stdout ?? "").split(/\r?\n/u).map((s) => s.trim()).filter(Boolean).map((c, idx) => [c, idx]));
        let best = null;
        for (const id of candidateIds) {
          let recCommit = null;
          try { recCommit = JSON.parse(String(fs.readFileSync(join(root, "evidence", `dispatch-record-${id}.json`), "utf8")))?.candidateCommit ?? null; } catch { recCommit = null; }
          const r = typeof recCommit === "string" && rank.has(recCommit) ? rank.get(recCommit) : Number.MAX_SAFE_INTEGER;
          if (best === null || r < best.rank) best = { id, rank: r };
        }
        if (best !== null && best.rank < Number.MAX_SAFE_INTEGER) return best.id;
      }
    } catch { /* fall back to last candidate */ }
  }
  return candidateIds.at(-1) ?? null;
}

const recordedCandidateOf = (path, read) => {
  try {
    const doc = JSON.parse(read(path, "utf8"));
    return doc?.candidate?.commit ?? doc?.commit ?? null;
  } catch { return null; }
};

const hasRegisteredCriticRound = (root, spec, exists, readFile) => {
  try {
    const dir = posix.dirname(String(spec ?? "").replace(/\\/gu, "/"));
    const manifestPath = resolve(root, dir, "lifecycle.json");
    if (!exists(manifestPath)) return false;
    const manifest = JSON.parse(String(readFile(manifestPath, "utf8")));
    for (const artifact of Array.isArray(manifest?.artifacts) ? manifest.artifacts : []) {
      if (artifact?.class !== "candidate-evidence" || typeof artifact.path !== "string") continue;
      if (!artifact.path.toLowerCase().endsWith(".json")) continue;
      const abs = resolve(root, artifact.path);
      if (!exists(abs)) continue;
      let rec = null;
      try { rec = JSON.parse(String(readFile(abs, "utf8"))); } catch { continue; }
      if (Number.isSafeInteger(rec?.course?.reviewRound) && rec.course.reviewRound >= 1) return true;
    }
  } catch { /* unreadable manifest defers to preflight */ }
  return false;
};

/** C107-M1: handles `prepare-dispatch.mjs critic --label`, including Round 1 Full-Verify auto-wiring on feature/epic profiles. */
export function prepareCriticLabelEvidence({ root, spec, base, candidate, guardrails, evidencePaths, allowMissingVerify, priorCritic, deltaRequest, label, command, verb, exists, readFile, run, step, stopCritic, stopped, outcome, commitStepFor, criticArgv, input, selfPath, shellWord, asReason, gitOutput }) {
  // C110-B4c / AGY109-1: fail fast BEFORE running tests/committing diagnostic evidence when a prior Critic round is already registered and no --delta-request was passed (prepareCriticDispatch defaults both to null).
  if ((deltaRequest === undefined || deltaRequest === null) && (priorCritic === undefined || priorCritic === null) && hasRegisteredCriticRound(root, spec, exists, readFile)) {
    return stopped(verb, "preflight", {
      code: "CCA-REQUESTED-MODE",
      reason: "A prior Critic review lineage round is already registered for this feature; every round after round 1 must be requested as a delta round (never a plain full-round --label diagnostic).",
      repair: `Use the single-command delta route instead (before running tests or committing diagnostic evidence): node ${HERE.replace(/\\/gu, "/")}/prepare-dispatch.mjs critic-round prepare --root ${root} --auto --model-id <model-id> (or pass --delta --delta-input <scratch/delta-input.json> --label ${label} --commit -- <check command>, or run critic-delta-round.mjs).`,
    }, "CCA-REQUESTED-MODE");
  }
  const evidenceDir = posix.join(posix.dirname(spec.replace(/\\/gu, "/")), "evidence");
  const out = `${evidenceDir}/${label}.json`, log = `${evidenceDir}/${label}.log`, verifyOut = `${evidenceDir}/${label}-verify.json`;
  // C110-CX109-6: fail fast BEFORE running tests or committing diagnostic evidence when explicit --evidence exists untracked on disk.
  const existingExplicit = (Array.isArray(evidencePaths) ? evidencePaths : []).filter((ep) => typeof ep === "string" && ep !== "" && ep !== out && ep !== verifyOut && exists(resolve(root, ep)));
  if (existingExplicit.length > 0 && nodeFs.existsSync(resolve(root, ".git"))) {
    let resolvedCandidate = "";
    try { resolvedCandidate = String(closeGit(root, ["rev-parse", "--verify", "--quiet", `${candidate}^{commit}`]) ?? "").trim(); } catch { resolvedCandidate = ""; }
    const untrackedExplicit = resolvedCandidate === "" ? [] : existingExplicit.filter((ep) => {
      try { return String(closeGit(root, ["ls-tree", "-r", "--name-only", candidate, "--", ep], { accept: [0, 128] }) ?? "").trim() === "" && String(closeGit(root, ["ls-tree", "-r", "--name-only", "HEAD", "--", ep], { accept: [0, 128] }) ?? "").trim() === ""; } catch { return false; }
    });
    if (untrackedExplicit.length > 0) {
      return stopped(verb, "preflight", {
        code: "CBB-EVIDENCE-UNTRACKED",
        reason: `the evidence path(s) ${untrackedExplicit.join(", ")} exist on disk but are not committed in candidate ${String(candidate).slice(0, 12)} or HEAD, so the dispatch gate would refuse them after diagnostic evidence is generated (RDP-REQUIRED-PATH).`,
        repair: "Move or produce tracked evidence under specs/<feature-id>/evidence/, register it with register-feature-package.mjs and commit it in an evidence-only commit (or drop the untracked scratch path from --evidence when using --label, which creates and registers tracked evidence automatically), then rerun.",
      }, "CBB-EVIDENCE-UNTRACKED");
    }
  }
  if (exists(resolve(root, out)) && recordedCandidateOf(resolve(root, out), readFile) !== candidate) {
    return stopped(verb, "diagnostic", { code: "PREP-LABEL-OTHER-CANDIDATE", reason: `${out} does not record the candidate ${candidate}`, repair: "pass a new --label for this candidate: the evidence of an earlier candidate cannot stand for this one" }, "PREP-LABEL-OTHER-CANDIDATE");
  }
  const autoVerify = shouldAutoProduceR1FullVerify({ root, spec, candidate, evidencePaths, allowMissingVerify, priorCritic, deltaRequest, exists, readFile });
  if (gitOutput(run, ["log", "-1", "--format=%H", "--", out]) === "") {
    if (autoVerify) {
      if (exists(resolve(root, verifyOut))) {
        if (recordedCandidateOf(resolve(root, verifyOut), readFile) !== candidate) {
          return stopped(verb, "verify", { code: "PREP-LABEL-OTHER-CANDIDATE", reason: `${verifyOut} does not record the candidate ${candidate}`, repair: "pass a new --label for this candidate: the evidence of an earlier candidate cannot stand for this one" }, "PREP-LABEL-OTHER-CANDIDATE");
        }
      } else {
        const producedVerify = step("verify-evidence-producer.mjs", ["--root", root, "--mode", "critic", "--base", candidate, "--commit", candidate, "--out", verifyOut]);
        if (producedVerify.exit !== 0) return stopped(verb, "verify", asReason(producedVerify), "PREP-VERIFY-FAILED");
      }
    }
    if (!exists(resolve(root, out))) {
      const produced = step("critic-diagnostic-evidence.mjs", ["--root", root, "--spec", spec, "--log", log, "--out", out, "--candidate", candidate, "--base", base, ...guardrails.flatMap((path) => ["--guardrail", path]), ...(autoVerify ? ["--full-verify", verifyOut] : []), "--", ...command]);
      if (produced.exit !== 0) return stopped(verb, "diagnostic", asReason(produced), "PREP-DIAGNOSTIC-FAILED");
    }
    const regVerifyPaths = [];
    if (autoVerify) {
      const regVerify = step("register-feature-package.mjs", ["--root", root, "--add-verify-evidence", verifyOut]);
      if (regVerify.exit !== 0 || regVerify.value?.status === "refused") return stopCritic("register", regVerify, "PREP-REGISTER-FAILED");
      if (typeof regVerify.value?.manifestPath === "string") regVerifyPaths.push(regVerify.value.manifestPath);
    }
    const registered = step("register-feature-package.mjs", ["--root", root, "--add-diagnostic-evidence", out]);
    if (registered.exit !== 0 || registered.value?.status === "refused") return stopCritic("register", registered, "PREP-REGISTER-FAILED");
    const diagRegPaths = Array.isArray(registered.value?.commitPaths) ? registered.value.commitPaths : (typeof registered.value?.manifestPath === "string" ? [registered.value.manifestPath] : []);
    const commitPaths = [...new Set([out, log, ...(autoVerify ? [verifyOut] : []), ...regVerifyPaths, ...diagRegPaths])];
    const commit = commitStepFor({ root, commitPaths, step });
    return outcome(verb, "commit-required", { commitPaths, commit, rerun: { executable: process.execPath, argv: [selfPath, ...criticArgv(input)] },
      next: `${commit.route === "owned-commit" ? `Run this one command, it commits exactly commitPaths (the manifest together with the evidence it lists): ${commit.argv.map(shellWord).join(" ")}` : "Run the steps of commit in order, they stage and commit exactly commitPaths in one evidence-only commit"}; then run the identical command again (rerun). Change nothing else first.` });
  }
  evidencePaths.push(out);
  if (autoVerify && exists(resolve(root, verifyOut)) && gitOutput(run, ["log", "-1", "--format=%H", "--", verifyOut]) !== "" && !evidencePaths.includes(verifyOut)) {
    evidencePaths.push(verifyOut);
  }
  return null;
}

const DELTA_LABEL = /^[A-Za-z0-9][A-Za-z0-9._-]{0,80}$/u;
const LAUNCH_FLAGS = new Set(["--root", "--spec", "--base", "--candidate", "--evidence", "--guardrail", "--registration-commit", "--delta-request", "--task-id"]);

/** The flags the delta driver's launch line carries (`... critic-round prepare <flags> --model-id ...`, scripts/critic-delta-round.mjs), or null when the line is not that shape. */
function launchFlags(launch) {
  const match = typeof launch === "string" ? /critic-round prepare (.+?) --model-id /u.exec(launch) : null;
  if (match === null) return null;
  const tokens = match[1].split(/\s+/u), carried = { evidence: [], guardrails: [] };
  for (let index = 0; index < tokens.length; index += 2) {
    const [flag, value] = [tokens[index], tokens[index + 1]];
    if (!LAUNCH_FLAGS.has(flag) || value === undefined || value.startsWith("--")) return null;
    if (flag === "--evidence") carried.evidence.push(value); else if (flag === "--guardrail") carried.guardrails.push(value); else carried[flag.slice(2)] = value;
  }
  return ["spec", "base", "candidate"].every((key) => typeof carried[key] === "string") ? carried : null;
}

/**
 * C73 G5 (AG7b): `prepare --delta`. The delta driver (critic-delta-round.mjs) already runs evidence with --base, registration, the delta skeleton and request and the preflight, and stops where a person must act; this runs
 * it from the same command line and then prepares the round over the flags its launch carries. Returns `{ refusal }` (the driver's own stop, kept whole) or `{ options }` for the ordinary preparation.
 */
function deltaRound(options, deps, host) {
  const missing = [...(options.deltaInput === undefined ? ["--delta-input"] : []), ...(options.label === undefined ? ["--label"] : []), ...((options.command ?? []).length === 0 ? ["a check command after --"] : [])];
  if (missing.length > 0) return { refusal: argumentRefusal(host, "prepare", `--delta needs ${missing.join(", ")} (the delta round names its evidence after --label and produces it itself)`) };
  if (!DELTA_LABEL.test(options.label)) return { refusal: argumentRefusal(host, "prepare", "--label takes letters, digits, dot, underscore and hyphen") };
  const evidenceDir = `${posix.dirname(options.spec.replace(/\\/gu, "/"))}/evidence`;
  const log = `${evidenceDir}/${options.label}.log`, out = `${evidenceDir}/${options.label}.json`;
  const argv = [join(HERE, "critic-delta-round.mjs"), "--root", options.root, "--spec", options.spec, "--base", options.base, "--candidate", options.candidate, "--log", log, "--out", out, "--input", options.deltaInput,
    ...(options.commit === true ? ["--commit"] : []), ...(options.confirmFullRound === true ? ["--confirm-full-round"] : []), "--", ...options.command];
  const ran = (deps.runCommand ?? ((exe, args) => nodeSpawn(exe, args, { cwd: options.root, encoding: "utf8", shell: false, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, CLAUDE_PROJECT_DIR: options.root } })))(process.execPath, argv);
  const answer = host.lastJson(ran.stdout);
  if (answer === null || typeof answer !== "object") return { refusal: refuse(host, "delta-round", "prepare", "PREP-DELTA-ROUND-FAILED", `the delta round driver printed no result (exit ${ran.status ?? 1}): ${String(`${ran.stdout ?? ""}${ran.stderr ?? ""}`).trim().slice(0, 600)}`, "read the output above, fix the cause and run the identical command again") };
  if (answer.status !== "complete") {
    const step = String(answer.step ?? "delta-round");
    const next = Array.isArray(answer.next) ? answer.next.map(String) : [];
    return { refusal: host.stopped(VERB, "delta-round", { code: typeof answer.code === "string" ? answer.code : `PREP-DELTA-${step.toUpperCase()}`, reason: String(answer.detail ?? `the delta round stopped at step ${step}`).slice(0, 1500),
      repair: next.length > 0 ? (next.length === 1 ? next[0] : `run each step of delta.next in order as its own shell call (never chain with ';'): ${next.map((stepCmd, idx) => `(${idx + 1}) ${stepCmd}`).join(" -> ")}`) : "fix the cause named above and run the identical command again" }, "PREP-DELTA-ROUND-FAILED",
      { delta: { step, ...(answer.commitStep === undefined ? {} : { commitStep: answer.commitStep }), ...(answer.missing === undefined ? {} : { missing: answer.missing }), next, ...(answer.convergenceNotice === undefined ? {} : { convergenceNotice: answer.convergenceNotice }) } }) };
  }
  const carried = launchFlags(answer.launch);
  if (carried === null) return { refusal: refuse(host, "delta-round", "prepare", "PREP-DELTA-LAUNCH-UNREADABLE", "the delta round completed but printed no launch line this verb can read (critic-round prepare --root .. --spec .. --base .. --candidate .. --model-id ..)", "run the preflight's own critic-round prepare command printed by critic-delta-round.mjs by hand") };
  return { options: { ...options, delta: false, deltaInput: undefined, commit: undefined, confirmFullRound: undefined, label: null, command: [], spec: carried.spec, base: carried.base, candidate: carried.candidate, evidence: carried.evidence, guardrails: carried.guardrails,
    registrationCommit: carried["registration-commit"] ?? options.registrationCommit, deltaRequest: carried["delta-request"] ?? options.deltaRequest, taskId: carried["task-id"] ?? options.taskId } };
}

/**
 * C73 G12b (AC-264, section G12 item 7): every prepare writes the ONE shared admit request `scratch/session-critic-finalization-request.json` (critic-dispatch-preflight.mjs:529) and then admits it, so two prepares at once
 * (two ranges, or two labels of one range) overwrite each other's request between the write and the admit. One prepare at a time per repository: a second one waits a bounded time and is then refused with CRR-ROUND-BUSY naming
 * the running one (pid, label, age, wait), never a corrupt round. Real file system only: the in-memory test deps (`deps.mkdir`, `deps.writeFile`) take no lock.
 */
const FULL_COMMIT = /^[0-9a-f]{40}$/u;
/** C73 FE1: the briefing folder a plain range prepare will use (`<base12>-<candidate12>`, as prepare-dispatch.mjs names it), or null when it cannot be told before the preflight (symbolic base, a diagnostic label, a delta round). */
const predictedFolder = (options) => (options.delta !== true && (options.label === undefined || options.label === null) && FULL_COMMIT.test(String(options.base)) && FULL_COMMIT.test(String(options.candidate)) ? `${options.base.slice(0, 12)}-${options.candidate.slice(0, 12)}` : null);

/**
 * C73 FE1 (narrowing of the G12b lock): a prepare whose folder is known up front holds only that folder's lock through its preflight and briefing work, so rounds on different folders prepare side by side; the repository-wide lock is taken
 * only at the point the shared admit request is about to be written (the packet-id hook runs right before it) and held through the admit. Every other prepare (folder unknown, diagnostic label, delta) keeps the repository-wide lock for the whole run.
 */
export function prepareCriticRound(options, deps, host) {
  if (!(deps.mkdir === undefined && deps.writeFile === undefined && typeof options.root === "string")) return prepareCriticRoundUnlocked(options, deps, host);
  const holder = `critic-round prepare${options.sessionLabel === undefined ? "" : ` --session-label ${options.sessionLabel}`}`;
  const held = [];
  const take = (folder) => {
    try { held.push(acquireRoundLock({ root: options.root, folder, holder, ...(deps.roundLockWaitMs === undefined ? {} : { waitMs: deps.roundLockWaitMs }) })); }
    catch (error) { if (error?.code === "CRR-ROUND-BUSY") throw error; /* a lock that cannot be created at all (unwritable or missing root) leaves the prepare to fail at its own first write, as before */ }
  };
  const folder = predictedFolder(options);
  try {
    take(folder ?? PREPARE_LOCK_FOLDER);
    let shared = folder === null;
    return prepareCriticRoundUnlocked(options, folder === null ? deps : { ...deps, beforeSharedWrite: () => { if (!shared) { shared = true; take(PREPARE_LOCK_FOLDER); } } }, host);
  } catch (error) {
    // Only a running prepare refuses.
    if (error?.code === "CRR-ROUND-BUSY") return refuse(host, "lock", "prepare", "CRR-ROUND-BUSY", String(error.message), "run the identical command again once the running prepare has finished (it then reuses the packet id of its round)");
    throw error;
  } finally { for (const lock of held.reverse()) lock.release(); }
}

function prepareCriticRoundUnlocked(options, deps, host) {
  const root = options.root;
  const runner = criticRunnerFromEnv(deps.env ?? process.env);
  if (options.auto === true) {
    const hadExplicitTaskId = options.taskId !== undefined;
    const hadExplicitEvidence = Array.isArray(options.evidence) && options.evidence.length > 0;
    const autoSpawn = deps.runCommand ?? nodeSpawn;
    options = deriveAutoRoundInputs({
      root, options, runner, fs: fsOf(deps), spawn: autoSpawn,
      resolveDeltaCandidate: ({ featureId, head }) => (deps.exists === undefined && deps.readFile === undefined ? criticDeltaCandidate({ root, featureId, head })?.candidate ?? null : null),
    });
    // C115 (F-10a): auto-derived untracked evidence (e.g. root evidence/verify-latest.json) must not trip CBB-EVIDENCE-UNTRACKED; explicit --evidence still fails closed.
    if (!hadExplicitEvidence && Array.isArray(options.evidence) && options.evidence.length > 0
      && typeof options.candidate === "string" && options.candidate !== ""
      && autoSpawn("git", ["-C", root, "cat-file", "-e", `${options.candidate}^{commit}`], { encoding: "utf8", shell: false, timeout: 5000 })?.status === 0) {
      options = {
        ...options,
        evidence: options.evidence.filter((rel) => typeof rel === "string"
          && autoSpawn("git", ["-C", root, "cat-file", "-e", `${options.candidate}:${rel}`], { encoding: "utf8", shell: false, timeout: 5000 })?.status === 0),
      };
    }
    if (!hadExplicitTaskId && typeof options.taskId === "string" && options.taskId !== "") {
      // Only pass --task-id to preflight if a real dispatch record exists; otherwise fill request.taskId before admit.
      const evDir = join(root, "evidence");
      let hasRecord = false;
      try {
        hasRecord = fsOf(deps).existsSync(join(evDir, `dispatch-record-${options.taskId}.json`));
      } catch { hasRecord = false; }
      if (!hasRecord) options = { ...options, autoTaskId: options.taskId, taskId: undefined };
    }
  }
  const invalid = validatePrepareFlags(options, runner, host);
  if (invalid !== null) return invalid;
  // C75-B R-1 (PO tile 2026-12-02): `--confirm-full-round` also works on a plain round (it only writes `confirmFullRound: true` into the admit request below); `--delta-input` and `--commit` still belong to --delta, and the refusal prints the exact form.
  if (options.delta !== true && (options.deltaInput !== undefined || options.commit === true)) {
    const given = [...(options.deltaInput === undefined ? [] : ["--delta-input"]), ...(options.commit === true ? ["--commit"] : [])].join(" and ");
    return argumentRefusal(host, "prepare", `${given} belong to --delta (a delta round, which runs the delta round driver first); the working form is: node ${HERE.replace(/\\/gu, "/")}/prepare-dispatch.mjs critic-round prepare --root ${root} --spec <spec> --base <ref> --candidate <full commit id> --delta --delta-input <path> --label <name>${options.commit === true ? " --commit" : ""}${options.confirmFullRound === true ? " --confirm-full-round" : ""} -- <check command>; for a plain round remove ${given}`);
  }
  if (options.delta === true) {
    const delta = deltaRound(options, deps, host);
    if (delta.refusal !== undefined) return delta.refusal;
    options = delta.options;
  }
  const fs = fsOf(deps);
  const earlier = (folder) => { try { return readRoundState(root, folder, { fs }); } catch { return null; } };
  // The `critic` preparation is reused as it is; forward --model-id/--effort as --critic-model/--critic-effort so preflight enforces zone/effort routing before any packet is admitted (CL-3).
  const prepared = host.prepareCriticDispatch(
    { ...options, criticModel: options.criticModel ?? options.modelId, criticEffort: options.criticEffort ?? options.effort },
    {
      ...deps,
      reusePacketId: (folderPath) => {
        deps.beforeSharedWrite?.();
        const prev = earlier(posix.basename(folderPath))?.packetId ?? null;
        return prev !== null && isReusableRoundPacket({ root, packetId: prev, spawn: deps.spawn ?? nodeSpawn }) ? prev : null;
      },
    },
  );
  if (prepared.status === "commit-required") {
    const asRound = rerunAsRound(prepared, options, host);
    return { ...asRound, nextActions: commitNextActions(prepared, commandLine(asRound.rerun.argv)) };
  }
  if (prepared.status !== "ready") {
    if (prepared.stop?.code === "CDP-EVIDENCE-REQUIRED") {
      const isDelta = options.delta !== true && (options.deltaRequest === undefined || options.deltaRequest === null) && hasRegisteredCriticRound(root, options.spec, fs.existsSync, fs.readFileSync);
      const nextActions = evidenceNextActions(options, host, { isDelta });
      const firstCmd = nextActions[0]?.command ?? null;
      const prefix = firstCmd !== null
        ? `Do NOT run verify-evidence-producer.mjs alone on a feature package (it stops with CCA-DETERMINISTIC-UNAVAILABLE because registered Critic diagnostic evidence is also required). Run nextActions[0] to produce/register diagnostic evidence and open the Critic packet in one step: ${firstCmd}. `
        : "";
      return {
        ...prepared,
        verb: VERB,
        stop: {
          ...prepared.stop,
          reason: `${prefix}${prepared.stop.reason ?? ""}`,
          repair: firstCmd !== null
            ? `Run nextActions[0] (${firstCmd}) — it produces and registers diagnostic evidence and prepares the Critic packet in one step.`
            : prepared.stop.repair,
        },
        nextActions,
      };
    }
    return { ...prepared, verb: VERB };
  }
  const next = prepared.next ?? {};
  if (typeof next.requestPath !== "string" || !Array.isArray(next.briefings) || next.briefings.length === 0) {
    return refuse(host, "preflight", "prepare", "PREP-ROUND-NO-ADMIT-REQUEST", `the preflight returned no admit request (${String(next.nextStep ?? "a current-artifact review scope").slice(0, 300)})`, "a round needs an exact reviewed range: pass --base and --candidate");
  }
  const folderPath = posix.dirname(next.briefings[0].path);
  const folder = posix.basename(folderPath);
  // Fill every briefing slot BEFORE anything is admitted: an admitted packet without a dispatchable Critic would be stuck.
  const defaults = next.codexCriticLaunch?.admitRequestDefaults ?? null;
  // C70-M: the Codex T1 assurance comes from the route's adapter (the flag, else the launch default) through the closed table of the briefing builder; no source is a typed refusal before any file is written.
  const adapter = options.adapter ?? defaults?.route?.adapter;
  const assurance = Object.hasOwn(CODEX_T1_ASSURANCE_BY_ADAPTER, adapter) ? CODEX_T1_ASSURANCE_BY_ADAPTER[adapter] : null;
  if (runner === "codex" && assurance === null) {
    return refuse(host, "briefing", "prepare", "PREP-ROUND-NO-T1-ASSURANCE", `no T1 assurance is known for the Codex route adapter ${JSON.stringify(adapter ?? null)}; the briefing's T1_ASSURANCE slot is never guessed`, `omit --adapter (the launch default is ${Object.keys(CODEX_T1_ASSURANCE_BY_ADAPTER).join(", ")}) or pass an adapter with a recorded assurance`);
  }
  const spawn = [];
  for (const [index, file] of next.briefings.entries()) {
    if (runner === "claude") {
      const filled = host.prepareCriticFill({ root, briefing: file.path, fills: [`MODEL_ID=${options.modelId}`, `EFFORT=${options.effort}`] }, deps);
      if (filled.status !== "ready") return { ...filled, verb: VERB };
      // C72 W1-D (B5): the Agent call passes the same concrete model the briefing's MODEL_ID slot was filled with (the fill result's own model when it names one); a missing `model` was DISPATCH-MODEL-MISSING on every launch.
      spawn.push({ entryId: file.entryId, tool: "Agent", subagent_type: filled.next.subagent_type, model: filled.next.model ?? options.modelId, prompt: filled.next.prompt });
    } else if (runner === "antigravity") {
      const native = next.agyNativeRequests?.[index];
      if (native === undefined) return refuse(host, "briefing", "prepare", "PREP-ROUND-NO-NATIVE-REQUEST", `the preparation printed no native request for briefing ${file.path}`, "run the identical command again; report this code if it repeats");
      const target = resolve(root, native.suggestedRequestPath);
      (deps.mkdir ?? nodeFs.mkdirSync)(dirname(target), { recursive: true });
      (deps.writeFile ?? nodeFs.writeFileSync)(target, `${JSON.stringify(native.request, null, 2)}\n`, "utf8");
      spawn.push({ entryId: file.entryId, tool: "invoke_subagent", requestPath: native.suggestedRequestPath, prepareCommand: [process.execPath, join(HERE, "antigravity-native-dispatch-prepare.mjs"), "prepare", "--root", root, "--request", native.suggestedRequestPath] });
    } else {
      // C70-M: the Codex draft's three slots are filled here, like the Claude ones; the spawn instruction names the filled file and no slot. The file is the full briefing the
      // spawn_agent call carries; the draft the admit step lists stays untouched.
      let text;
      try { text = String(fs.readFileSync(resolve(root, file.path), "utf8")); } catch (error) { return refuse(host, "briefing", "prepare", "PREP-ROUND-NO-DRAFT", `the draft ${file.path} cannot be read (${error?.code ?? "error"})`, "run the identical command again; it writes the draft"); }
      let filled;
      try { filled = fillCriticBriefing({ text, carrier: "codex", values: new Map([["MODEL_ID", options.modelId], ["EFFORT", options.effort], ["T1_ASSURANCE", assurance]]) }); } catch (error) {
        return refuse(host, "fill", "prepare", String(error?.code ?? "PREP-FILL-FAILED"), String(error?.message ?? error), "fix the named value and run the identical command again; never edit the draft by hand");
      }
      const finalPath = file.path.replace(/\.briefing\.md$/u, ".final.md");
      fs.mkdirSync(dirname(resolve(root, finalPath)), { recursive: true });
      fs.writeFileSync(resolve(root, finalPath), filled.text, "utf8");
      spawn.push({ entryId: file.entryId, tool: "spawn_agent", agent_type: options.agentType, fork_turns: "none", briefing: finalPath, placeholders: [] });
    }
  }
  const requestTarget = resolve(root, next.requestPath);
  const request = JSON.parse(String((deps.readFile ?? nodeFs.readFileSync)(requestTarget, "utf8")));
  const sessionId = [defaults?.sessionId, `${options.sessionLabel ?? "critic"}-${String(request.packetId).slice(0, 8)}`].find((candidate) => typeof candidate === "string" && SAFE_ID.test(candidate));
  setIfOpen(request, "sessionId", sessionId);
  let resolvedTaskId = options.taskId;
  if ((typeof resolvedTaskId !== "string" || resolvedTaskId === "") && admitRequestPlaceholderPaths({ taskId: request.taskId }).length > 0) {
    let matchedId = null;
    const baseCommit = request.review?.base ?? options.base ?? null;
    const candidateCommit = request.review?.candidate ?? options.candidate ?? null;
    if (typeof baseCommit === "string" && typeof candidateCommit === "string") {
      try {
        const found = reviewAdmissionTaskIds({ root, baseCommit, candidateCommit });
        if (found.matching.length > 0) {
          matchedId = latestMatchingTaskId({ root, baseCommit, candidateCommit, candidateIds: found.matching, fs, spawn: deps.runCommand ?? nodeSpawn });
        } else if (found.considered.length === 0 && Array.isArray(next.taskIdResolution?.candidateTaskIds) && next.taskIdResolution.candidateTaskIds.length > 0) {
          matchedId = latestMatchingTaskId({ root, baseCommit, candidateCommit, candidateIds: next.taskIdResolution.candidateTaskIds, fs, spawn: deps.runCommand ?? nodeSpawn });
        }
      } catch { matchedId = null; }
    }
    resolvedTaskId = [matchedId, options.autoTaskId, `critic-r-${String(request.packetId).slice(0, 8)}`].find((candidate) => typeof candidate === "string" && candidate !== "");
  }
  setIfOpen(request, "taskId", resolvedTaskId ?? `critic-r-${String(request.packetId).slice(0, 8)}`);
  setIfOpen(request, "verdictPath", defaults?.verdictPath ?? `${folderPath}/verdict.json`);
  setIfOpen(request, "event", null);
  // C75-B R-1: the plain round's confirmation of a new FULL round after a released round that kept usable returns (SCF-PARTIAL-ROUND-FULL-REPEAT) is written here, so no hand edit of the scratch request is needed.
  if (options.confirmFullRound === true) request.confirmFullRound = true;
  const route = { routeId: options.routeId ?? defaults?.route?.routeId, runner, adapter: options.adapter ?? defaults?.route?.adapter, provider: options.provider ?? defaults?.route?.provider, modelTier: options.modelId, effortTier: options.effort };
  for (const [key, value] of Object.entries(route)) setIfOpen(request.route, key, value);
  (deps.writeFile ?? nodeFs.writeFileSync)(requestTarget, `${JSON.stringify(request, null, 2)}\n`, "utf8");
  const state = { schema: CRITIC_ROUND_SCHEMA, packetId: request.packetId, requestPath: next.requestPath, briefings: next.briefings.map(({ path }) => path), runner, createdAt: earlier(folder)?.createdAt ?? new Date().toISOString() };
  writeRoundState(root, folder, state, { fs });
  const admit = (deps.admitCli ?? runSessionCriticFinalizerCli)(["admit", "--root", root, "--request", next.requestPath]);
  let admission;
  if (admit.exitCode === 0 && ["admitted", "already-admitted"].includes(admit.output?.status)) admission = admit.output.status;
  else {
    const mapped = admitOutcome({ code: admit.output?.code, message: String(admit.output?.detail ?? "").replace(CODE_PREFIX, "") }, state);
    if (mapped.status !== "already-admitted") {
      // C72 W4-K4 (B21): the review unit is owned by an earlier, stuck packet of this round: the repair is the typed release, printed as the exact command (it releases only a packet that holds no Critic output).
      if (admit.output?.code === "CGB-CONFLICT") {
        return refuse(host, "admit", "prepare", "CGB-CONFLICT", String(admit.output?.detail ?? "the review unit is owned by another packet").slice(0, 1500),
          `if the owner is this round's own stuck packet and it is stuck, release it with node ${HERE.replace(/\\/gu, "/")}/prepare-dispatch.mjs ${VERB} close --root ${root} --folder ${folder} --release and run the identical prepare command again (a packet that holds Critic output is released too: its outputs stay with it as evidence, and the plain close command without --release still recovers an output instead; if the prepare then refuses SCF-PARTIAL-ROUND-FULL-REPEAT, add --confirm-full-round to the same command)`);
      }
      return refuse(host, "admit", "prepare", String(admit.output?.code ?? "SCF-INTERNAL"), String(admit.output?.detail ?? "the admission returned no usable result").slice(0, 1500),
        `fix the cause the code names (the request stays at ${next.requestPath}) and run the identical command again: it reuses this round's packet id. If the round was already finalized, run the close command: it answers with the recorded outcome`);
    }
    admission = "already-admitted";
  }
  const herePosix = HERE.replace(/\\/gu, "/");
  return host.outcome(VERB, "ready", { packetId: state.packetId, candidate: prepared.candidate, admission, folder, ...(prepared.previousRequest === undefined ? {} : { previousRequest: prepared.previousRequest }), ...(Array.isArray(prepared.warnings) && prepared.warnings.length > 0 ? { warnings: prepared.warnings } : {}),
    next: { spawn, ...(next.splitPath === undefined ? {} : { splitPath: next.splitPath }),
      close: `node ${herePosix}/prepare-dispatch.mjs ${VERB} close --root ${root} --folder ${folder}${runner === "codex" ? " [--message-file <the Critic's saved final message>] [--allow-caller-authored-fallback]" : ""}`,
      note: `spawn one fresh Critic per entry (when there are several, issue ALL the launches in ONE message: parallel calls, never one per message), hand over only the printed arguments${runner === "claude" ? " including model" : ""}, then run close.${runner !== "codex" ? ` Omit --message-file on ${runner} (the runner hook captures the Critic verdict automatically).` : ""} Finalize with close and commit the returned lineage paths BEFORE making any correction commit (prevents CCA-TRANSPORT-SOURCE-DRIFT).` } });
}

const finished = (host, state, commitPaths, extra = {}) => host.outcome(VERB, "ready", { packetId: state.packetId, finalized: true, commitPaths,
  next: { commit: "these paths are never committed by this verb: commit exactly commitPaths in one evidence-only commit BEFORE the next correction commit (git add -f -- <paths> when one is ignored)" }, ...extra });

export function closeCriticRound(options, deps, host) {
  const root = options.root;
  if (typeof options.folder !== "string" || options.folder === "") return argumentRefusal(host, "close", "--folder is required: the folder name the prepare step printed");
  let state;
  try { state = readRoundState(root, options.folder, { fs: fsOf(deps) }); } catch (error) { return refuse(host, "round", "close", String(error?.code ?? "CRR-ROUND-INVALID"), String(error?.message ?? error), "prepare the round again"); }
  if (state === null) return refuse(host, "round", "close", "PREP-ROUND-MISSING", `no round was prepared in ${options.folder}`, "run the prepare step first; it prints the close command with its folder");
  if (options.messageFile !== undefined && state.runner !== "codex") return argumentRefusal(host, "close", "--message-file belongs to the no-record Codex route only; this round's Critic returns through its stop, which keeps the verdict; if it kept none, run this close command again without --message-file: its recovery mode replays the final message the Critic's own stop captured");
  // C72 W2-K1 (CGB-CONFLICT): `options.release` (set by a `--release` flag once prepare-dispatch.mjs parses it) is the typed release of this round's stuck packet; it never discards a usable Critic output.
  if (options.release === true) {
    const released = releaseRoundPacket({ root, round: state });
    if (!released.ok) return refuse(host, "release", "close", released.code, released.message, "run the identical close command without the release option");
    // C75-B R-1: a packet that held Critic output is released too; `keptOutputs` says how many outputs stayed with it as evidence. A new FULL round after such a release is admitted with `--confirm-full-round` on the prepare command.
    return host.outcome(VERB, "ready", { packetId: state.packetId, released: true, keptOutputs: released.keptOutputs, next: { note: `the stuck packet no longer owns the review unit${released.keptOutputs > 0 ? ` (its ${released.keptOutputs} Critic output file(s) stay with it as evidence and are not part of the next round)` : ""}: run the prepare command again${released.keptOutputs > 0 ? " (if it then refuses SCF-PARTIAL-ROUND-FULL-REPEAT because the release kept usable returns, add --confirm-full-round to the same command)" : ""}; it admits a fresh packet under this folder. A new dispatch of the Critic is the last resort, and now it is needed` } });
  }
  // A finished round answers with what it recorded (exit 0); the finalizer would refuse the replay.
  const recorded = (deps.recordedOutcome ?? recordedRoundOutcome)({ root, packetId: state.packetId });
  if (recorded?.status === "recorded") return finished(host, state, [recorded.manifestPath, recorded.lineagePath]);
  if (recorded?.status === "consumed-unregistered") {
    // C72 W2-K1 (B24): a finalized round whose lineage is not registered is a typed retry over the SAME Critic output: the registration runs here, in process, and its refusal prints the rule and the cause.
    let retry;
    try { retry = (deps.addLineageFn ?? addCriticReviewLineage)({ root, packetId: state.packetId }); } catch { retry = null; }
    if (retry?.status === "lineage-added" || retry?.status === "already-registered") {
      return finished(host, state, Array.isArray(retry.commitPaths) ? retry.commitPaths : [retry.manifestPath, retry.lineagePath].filter((path) => typeof path === "string"),
        { recovery: { used: true, reason: "PREP-ROUND-LINEAGE-OPEN", input: "the-finalized-critic-output", step: "lineage-registered-in-process" } });
    }
    return refuse(host, "lineage", "close", "PREP-ROUND-LINEAGE-OPEN", `this round was finalized but its lineage is not registered yet${retry?.code === undefined ? "" : ` (cause ${retry.code}: ${String(retry.message ?? "").slice(0, 1200)})`}`,
      `the Critic output is kept and the round is finalized: this is a typed retry, never a new dispatch. Fix the named cause and run the identical close command again, or run register-feature-package.mjs --root ${root} --add-review-lineage --packet ${state.packetId}, then commit the paths it prints`);
  }
  // C73 G12b: the admit request is ONE shared file; a later prepare of another round replaces it. Finalizing would then act on that other round's request, so the close says so and repairs it by preparing this folder again (it reuses its packet id).
  let requestOwner = null;
  try { requestOwner = JSON.parse(String(fsOf(deps).readFileSync(resolve(root, state.requestPath), "utf8")))?.packetId ?? null; } catch { requestOwner = null; }
  if (typeof requestOwner === "string" && requestOwner !== state.packetId) {
    return refuse(host, "request", "close", "CRR-REQUEST-REPLACED", `the shared request ${state.requestPath} now belongs to packet ${requestOwner}, a later prepare of another round, not to this round's packet ${state.packetId}; nothing was written`,
      "run the prepare command of this round again (it reuses this round's packet id and writes its request back), then this close command; prepare rounds one after another, closing each before the next");
  }
  let collected = collectRoundVerdict({ root, round: state, messageFile: options.messageFile, mergeFn: runCriticSplitMergeForRound, folder: options.folder });
  // C72 W2-K1 (PO requirement 2026-11-29, B17): the recovery mode of this close. It is entered by the close itself, never by a file the caller writes: when the packet holds no usable Source return, the final
  // message the Critic's own stop captured (lib/critic-round.mjs, written by hooks/critic-verdict-stop-check.mjs into the private packet directory) is replayed through the Source-return issuer and collected again.
  let recovery = null;
  if (!collected.ok && RECOVERABLE_COLLECT.has(collected.code)) {
    const salvaged = salvageCapturedReturn({ root, round: state });
    if (salvaged.ok && salvaged.replayed > 0) {
      recovery = { used: true, reason: collected.code, input: "captured-final-message-of-the-critic-stop", replayed: salvaged.replayed };
      collected = collectRoundVerdict({ root, round: state, messageFile: options.messageFile, mergeFn: runCriticSplitMergeForRound, folder: options.folder });
    } else if (!salvaged.ok) collected = { ...collected, message: `${collected.message}; recovery tried and found nothing: ${salvaged.message}` };
  }
  if (!collected.ok) {
    // C73 G8 (B17 rest): the repair names the ONE exact command of this round (the folder is the one the caller passed).
    const closeLine = roundCloseCommand({ root, packetId: state.packetId, folder: options.folder, fs: fsOf(deps) });
    return refuse(host, "collect", "close", collected.code, collected.message, `run ${closeLine === null ? "the identical close command" : `exactly ${closeLine}`} again once the named cause is fixed; nothing was written. The close enters its recovery mode itself when the Critic's own stop was captured; a new dispatch is the last resort`);
  }
  const fs = fsOf(deps);
  let verdictPath;
  try { verdictPath = JSON.parse(String(fs.readFileSync(resolve(root, state.requestPath), "utf8"))).verdictPath; } catch { verdictPath = null; }
  const inside = typeof verdictPath === "string" && verdictPath !== "" ? relative(resolve(root), resolve(root, verdictPath)) : "";
  if (inside === "" || inside.startsWith("..") || /^[A-Za-z]:|^[\\/]/u.test(verdictPath)) return refuse(host, "request", "close", "PREP-ROUND-REQUEST", `the request file ${state.requestPath} names no repository-relative verdictPath`, "run the prepare step again");
  fs.mkdirSync(dirname(resolve(root, verdictPath)), { recursive: true });
  fs.writeFileSync(resolve(root, verdictPath), `${JSON.stringify(collected.verdict, null, 2)}\n`, "utf8");
  const finalizeArgv = ["finalize", "--root", root, "--request", state.requestPath, ...(options.allowCallerAuthoredFallback === true ? ["--allow-caller-authored-fallback"] : []), ...(options.stage === true ? ["--stage"] : [])];
  let result = (deps.finalizeCli ?? runSessionCriticFinalizerCli)(finalizeArgv);
  // C72 W2-K1 (B21): a stale admission (the request names another route than the packet was admitted with) is re-bound ONCE, only for a verdict a runner record issued (never a caller-authored one), and the
  // receipt says both values. The finalizer re-derives every binding, so nothing is granted here: the request is brought to what the sealed packet says, or the refusal stays.
  if (result.output?.code === "SCF-PRELAUNCH-BINDING" && collected.callerAuthored === false) {
    const rebound = reboundRequestRoute({ root, round: state, fs });
    if (rebound.length > 0) {
      recovery = { ...(recovery ?? { used: true, reason: "SCF-PRELAUNCH-BINDING" }), used: true, reboundRoute: rebound };
      result = (deps.finalizeCli ?? runSessionCriticFinalizerCli)(finalizeArgv);
    }
  }
  const output = result.output ?? {};
  if (result.exitCode !== 0 || output.status !== "completed") {
    return host.stopped(VERB, "finalize", { code: String(output.code ?? "SCF-INTERNAL"), reason: String(output.detail ?? `finalize returned status ${output.status ?? "none"}`).slice(0, 1500),
      repair: "fix the cause the code names and run the identical close command again; a round that was already finalized is answered with its recorded outcome" }, "SCF-INTERNAL", output.recordedLineage === undefined ? {} : { recordedLineage: output.recordedLineage });
  }
  const lineage = output.lineage ?? null;
  const baseCommitPaths = [...(Array.isArray(output.paths) ? output.paths : []), ...(Array.isArray(lineage?.commitPaths) ? lineage.commitPaths : [])];
  let derivedCommitPaths = [];
  let derivedStaged = false;
  if (collected.verdict?.pass === true || collected.verdict?.verdict === "pass") {
    try {
      const feature = stateSnapshot(root).state?.activeFeature;
      if (feature?.id && typeof feature?.planPath === "string" && feature.planPath !== "") {
        const courseBytes = readSliceQueueSource(sliceQueueLocation({ root, planDir: dirname(feature.planPath) }), { maxBytes: SLICE_QUEUE_MAX_BYTES }).bytes;
        const course = JSON.parse(courseBytes.toString("utf8"));
        if (validateSliceQueue(course).ok && course.feature === feature.id) {
          const coverage = evaluateRepositoryCriticSkipCoverage({ root, taskIds: course.slices.map((slice) => slice.id) });
          if (coverage.requiredTaskIds.length > 0) {
            // C110-B2: closeCriticRound runs BEFORE state.packetId's lineage is committed to HEAD. Restricting
            // derivation to state.packetId's OWN diff range (never courseChainFinding against pre-commit HEAD)
            // keeps every derived addendum permanently valid and prevents poisoning earlier-round slices with
            // the previous round's packetId (which broke Round 4 with CDP-REVIEW-ADMISSION). Course-chain
            // addenda for earlier failed-round slices are derived once at finish-feature after lineage commits.
            const derived = deriveCriticAddenda(root, coverage.requiredTaskIds, { failOnWriteError: false, onlyPacketId: state.packetId, ownRangeOnly: true });
            derivedCommitPaths = [...new Set(derived.commitPaths)].sort();
          }
        }
      }
    } catch { /* best-effort: missing slice queue or unreadable state never fails closeCriticRound */ }
    if (options.stage === true && derivedCommitPaths.length > 0) {
      try {
        closeGit(root, ["add", "-f", "--", ...derivedCommitPaths]);
        derivedStaged = true;
      } catch { /* best-effort staging */ }
    }
  }
  const commitPaths = [...baseCommitPaths];
  for (const path of derivedCommitPaths) {
    if (!commitPaths.includes(path)) commitPaths.push(path);
  }
  // C109-B1: keep staged and lineage.commitPaths/commitInstruction in lockstep with commitPaths when derived addenda are added/staged,
  // so no auto-staged evidence/* files are left stranded in the git index after the agent commits the lineage paths.
  const stagedOut = output.staged === undefined
    ? undefined
    : (derivedStaged ? [...new Set([...(Array.isArray(output.staged) ? output.staged : []), ...derivedCommitPaths])] : output.staged);
  // C110-OPT-1: write a unique per-packet GIT-03 commit message file so Round 2+ never collides on scratch/commit-msg/lineage.txt.
  let commitMessageFile = null;
  if (commitPaths.length > 0 && typeof state.packetId === "string" && state.packetId.length >= 8) {
    try {
      const msgRel = `scratch/commit-msg/lineage-${state.packetId.slice(0, 8)}.txt`;
      const subject = typeof lineage?.commitMessageHint === "string" && lineage.commitMessageHint.trim() !== "" ? lineage.commitMessageHint.trim() : `chore(evidence): register Critic lineage ${state.packetId.slice(0, 8)}`;
      fs.mkdirSync(dirname(resolve(root, msgRel)), { recursive: true });
      fs.writeFileSync(resolve(root, msgRel), `${subject}\n\nAI-Assisted: true\nDispatch: stage-0 (elephant)\n`, "utf8");
      commitMessageFile = msgRel;
    } catch { /* best-effort */ }
  }
  const commitFHint = commitMessageFile === null ? "" : ` -F ${commitMessageFile} -- ${commitPaths.join(" ")}`;
  const lineageOut = lineage !== null && typeof lineage === "object"
    ? {
      ...lineage,
      ...(derivedCommitPaths.length > 0 ? { commitPaths } : {}),
      ...(commitMessageFile === null ? {} : { commitMessageFile }),
      ...(typeof lineage.commitInstruction === "string" && derivedCommitPaths.length > 0
        ? { commitInstruction: `The lineage and derived Critic disposition addenda of this round are ready (${commitPaths.length} paths). Commit ALL commitPaths together in ONE evidence-only commit BEFORE the next correction commit: git add -f -- ${commitPaths.join(" ")}; then git commit${commitFHint}${typeof lineage.commitMessageHint === "string" ? ` (suggested subject: ${lineage.commitMessageHint})` : ""}.` }
        : typeof lineage.commitInstruction === "string" && commitMessageFile !== null
          ? { commitInstruction: `${lineage.commitInstruction} Ready commit message file: git commit${commitFHint}.` }
          : {}),
    }
    : lineage;
  const activeProfile = (() => {
    for (const rel of ["project/pipeline-state.json", ".claude/pipeline-state.json"]) {
      try { const p = JSON.parse(String(fs.readFileSync(resolve(root, rel), "utf8")))?.planSubmission?.profile; if (typeof p === "string" && p !== "") return p; } catch { /* next */ }
    }
    return null;
  })();
  const findingsList = Array.isArray(collected.verdict?.findings) ? collected.verdict.findings : null;
  const blockingCount = findingsList === null ? 0 : findingsList.filter((f) => f?.severity === "blocker" || f?.severity === "major").length;
  const minorCount = findingsList === null ? 0 : findingsList.filter((f) => f?.severity === "minor").length;
  const passAction = collected.verdict?.pass === true && blockingCount === 0
    ? (minorCount > 0
      ? (activeProfile === "epic"
        ? `PASS (0 blockers, 0 majors, ${minorCount} minor(s), epic profile): commit commitPaths, then clear the minor findings in a delta round or obtain PO residual acceptance (pipeline-state.mjs render-signing-request --kind residual-acceptance --critic-packet ${state.packetId}) before finish-feature.mjs --one-shot.`
        : `PASS (0 blockers, 0 majors, ${minorCount} minor(s)): commit commitPaths and proceed directly to finish-feature.mjs --one-shot; do NOT open follow-up fix slices or extra Critic rounds solely for minor findings (open minors are disclosed in the PO acceptance signature and carried automatically into docs/state.md and backlog/items/ at close).`)
      : "PASS (0 findings): commit commitPaths and proceed directly to finish-feature.mjs --one-shot.")
    : null;
  return finished(host, state, commitPaths,
    { origin: collected.origin, callerAuthored: collected.callerAuthored, verdictPass: collected.verdict?.pass === true, findingsCount: findingsList === null ? null : findingsList.length, ...(passAction === null ? {} : { passAction }), ...(commitMessageFile === null ? {} : { commitMessageFile }), lineage: lineageOut, ...(recovery === null ? {} : { recovery }), ...(stagedOut === undefined ? {} : { staged: stagedOut }), ...(output.stageRefused === undefined ? {} : { stageRefused: output.stageRefused }) });
}

const CLI_SINGLE_FLAGS = new Map([
  ["--root", "root"], ["--spec", "spec"], ["--base", "base"], ["--candidate", "candidate"],
  ["--task-id", "taskId"], ["--prior-critic", "priorCritic"], ["--delta-request", "deltaRequest"],
  ["--correction-input-bindings", "correctionInputBindings"], ["--registration-commit", "registrationCommit"],
  ["--successor-of", "successorOf"], ["--model-id", "modelId"], ["--effort", "effort"],
  ["--session-label", "sessionLabel"], ["--agent-type", "agentType"], ["--route-id", "routeId"],
  ["--adapter", "adapter"], ["--provider", "provider"], ["--delta-input", "deltaInput"],
  ["--label", "label"], ["--folder", "folder"], ["--message-file", "messageFile"],
]);
const CLI_BOOL_FLAGS = new Map([
  ["--auto", "auto"], ["--delta", "delta"], ["--commit", "commit"], ["--confirm-full-round", "confirmFullRound"], ["--allow-missing-verify", "allowMissingVerify"],
  ["--allow-caller-authored-fallback", "allowCallerAuthoredFallback"], ["--stage", "stage"], ["--release", "release"],
]);

/** GF16-12: Standalone CLI entry for critic-round-cli.mjs supporting --help and --auto. */
export function runCriticRoundCli(argv = process.argv.slice(2), deps = {}, host = null) {
  if (argv.length === 0 || (argv.length === 1 && ["--help", "-h"].includes(argv[0]))) {
    return { exitCode: 0, help: CRITIC_ROUND_HELP };
  }
  const sub = argv[0];
  const cliHost = host ?? {
    usageRepair: (verb) => `usage: ${verb === "critic-round prepare" ? CRITIC_ROUND_PREPARE_EXAMPLE : "node <plugin-root>/scripts/critic-round-cli.mjs close --root <root> --folder <folder>"}`,
    stopped: (verb, step, stop, code) => ({ status: "stopped", verb, step, stop: { code, ...stop } }),
    outcome: (verb, status, extra = {}) => ({ verb, status, ...extra }),
    lastJson: (text) => {
      for (const line of String(text ?? "").trim().split(/\r?\n/u).reverse()) {
        try { return JSON.parse(line); } catch { /* not JSON */ }
      }
      return null;
    },
    criticArgv: () => [],
    prepareCriticDispatch: () => ({ status: "stopped", stop: { code: "PREP-HOST-UNAVAILABLE", reason: "host prepareCriticDispatch not supplied" } }),
    prepareCriticFill: () => ({ status: "stopped", stop: { code: "PREP-HOST-UNAVAILABLE", reason: "host prepareCriticFill not supplied" } }),
    SELF: fileURLToPath(import.meta.url),
  };
  if (!["prepare", "close"].includes(sub)) {
    return { exitCode: 2, result: argumentRefusal(cliHost, "prepare", `expected prepare or close, got ${JSON.stringify(sub)}`) };
  }
  const split = argv.indexOf("--");
  const flagSlice = split < 0 ? argv.slice(1) : argv.slice(1, split);
  const options = { verb: VERB, round: sub, evidence: [], guardrails: [], command: split < 0 ? [] : argv.slice(split + 1) };
  for (let i = 0; i < flagSlice.length; i += 1) {
    const token = flagSlice[i];
    if (CLI_BOOL_FLAGS.has(token)) { options[CLI_BOOL_FLAGS.get(token)] = true; continue; }
    if (token === "--evidence" || token === "--guardrail") {
      const value = flagSlice[i + 1];
      if (value === undefined || value.startsWith("--")) return { exitCode: 2, result: argumentRefusal(cliHost, sub, `${token} needs a value`) };
      options[token === "--evidence" ? "evidence" : "guardrails"].push(value);
      i += 1;
      continue;
    }
    if (CLI_SINGLE_FLAGS.has(token)) {
      const value = flagSlice[i + 1];
      if (value === undefined || value.startsWith("--")) return { exitCode: 2, result: argumentRefusal(cliHost, sub, `${token} needs a value`) };
      options[CLI_SINGLE_FLAGS.get(token)] = value;
      i += 1;
      continue;
    }
    return { exitCode: 2, result: argumentRefusal(cliHost, sub, `unknown flag ${token}`) };
  }
  if (typeof options.root !== "string" || options.root === "") {
    return { exitCode: 2, result: argumentRefusal(cliHost, sub, "--root <root> is required") };
  }
  options.root = resolve(options.root);
  const result = (sub === "prepare" ? prepareCriticRound : closeCriticRound)(options, deps, cliHost);
  return { exitCode: result?.status === "ready" ? 0 : 2, result };
}

if (isDirectInvocation(import.meta.url)) {
  const ran = runCriticRoundCli();
  if (ran.help !== undefined) process.stdout.write(ran.help);
  else process.stdout.write(`${JSON.stringify(ran.result, null, 2)}\n`);
  process.exitCode = ran.exitCode;
}
