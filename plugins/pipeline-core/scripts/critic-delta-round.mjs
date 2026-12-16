#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0
/**
 * critic-delta-round.mjs -- C68 D11 (R3/A2): the ONE route for a Critic delta round (round 2 and later).
 *
 * It orchestrates the verbs the route already has, in their order, and stops where a person must act:
 *   1. critic-diagnostic-evidence.mjs     (skipped when the diagnostic file exists)
 *   2. register-feature-package.mjs --add-diagnostic-evidence
 *   3. the evidence commit                 PRINTED, never run (C72 W2-K2: with --commit the driver makes it itself, from a message file it writes, and goes on; the commit executor lives in
 *                                          lib/critic-diagnostic-producer.mjs, so this file still runs no git commit and a run without --commit commits nothing)
 *   4. register-feature-package.mjs --write-delta-skeleton   (only when the input file is missing)
 *   5. the two judgment fields             the Coordinator's: this driver never fills coordinatorImpactConfirmed or impactAmbiguous
 *   6. register-feature-package.mjs --add-delta-request       (the verb names the invariant ids still missing; this driver never invents one)
 *   7. the request commit                  PRINTED, never run (or made with --commit, as step 3)
 *   8. critic-dispatch-preflight.mjs with the arguments the verb printed; then the exact Critic launch is printed (C44: one narrow delta Critic, the request's range)
 *
 * Resumable: the state is observed, not stored. A rerun with the same command line skips what exists and is committed and stops at the next
 * missing fact. `--confirm-full-round` is passed to the verb only when the caller gave it. Exit 0 = the preflight ran, 2 = unusable command
 * line, 3 = stopped with the next step named, otherwise the preflight's own exit code.
 *
 * Usage: critic-delta-round.mjs --root <root> --spec <spec path> --log <specs/<feature>/evidence/NAME.log> --out <specs/<feature>/evidence/NAME.json>
 *          --input <delta input.json> [--candidate <ref>] [--base <ref>] [--feature <id>] [--confirm-full-round] -- <diagnostic command ...>
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { isDirectInvocation } from "../lib/entrypoint.mjs";
import { readConsumerVerifyConfiguration } from "../lib/consumer-verify.mjs";
import { classifyEvidenceOnlyFollowers } from "../lib/critic-course-admission.mjs";
import { criticDeltaCandidate, criticDeltaTail } from "../lib/feature-package-registration.mjs";
import { DELTA_INPUT_SHAPE } from "../lib/feature-package-registration.mjs";
import { commitEvidencePaths } from "../lib/critic-diagnostic-producer.mjs";
import { CRITIC_DIAGNOSTIC_SCHEMA } from "../lib/critic-diagnostic-evidence.mjs";
import { deriveRequiredCriticGuardrails } from "../lib/critic-required-guardrails.mjs";
import { LINEAGE_FILE } from "../lib/feature-package-registration-support.mjs";
import { findReusableProductReceipt } from "./verify-evidence-producer.mjs";
import { CORRECTION_NOTICE_FROM_ROUND, correctionNoticeOnce } from "../lib/module-dispatch-scope.mjs";
import { runPreparedScriptInProcess } from "./prepare-dispatch-inprocess.mjs";

export const DELTA_ROUND_SCHEMA = "pipeline.critic-delta-round.v1";
const HERE = import.meta.dirname;
const JUDGMENT_FIELDS = ["coordinatorImpactConfirmed", "impactAmbiguous"];
/** The keys of a delta input file (the verb's own closed set: the two judgments, the two optional fields and the ignored legacy key). */
const INPUT_KEYS = [...JUDGMENT_FIELDS, "changedBehaviorClaims", "pathInvariantMap", "trustBoundaryChanged"];
const TRAILERS = ["AI-Assisted: true", "Dispatch: stage-0 (elephant)"];
const USAGE = "critic-delta-round.mjs --root <root> --spec <spec path> --log <evidence .log> --out <evidence .json> --input <delta input.json> [--candidate <ref>] [--base <ref>] [--feature <id>] [--confirm-full-round] [--commit] -- <diagnostic command ...>";
// C72 W2-K2 (C31): the commit message the driver writes for the commits it prints or makes; C44: the one id of a Pipeline-owned evidence artifact (an artifact is no behaviour of the product).
const MESSAGE_FILE = "scratch/critic-delta-round-commit.txt";
const PIPELINE_EVIDENCE_INVARIANT = "pipeline-evidence-artifact";

function parseArgv(argv) {
  const values = new Map();
  const names = new Set(["root", "spec", "log", "out", "input", "candidate", "base", "feature"]);
  const split = argv.indexOf("--");
  const head = split < 0 ? argv : argv.slice(0, split);
  const command = split < 0 ? [] : argv.slice(split + 1);
  let confirm = false, autoCommit = false;
  // C73 S4b (4): the whole command line is read before anything is refused, so one run lists every problem (an unknown or repeated argument, a missing value, a missing required argument).
  const problems = [];
  const valueOf = (i) => (typeof head[i + 1] === "string" && head[i + 1] !== "" && !head[i + 1].startsWith("--") ? head[i + 1] : null);
  for (let i = 0; i < head.length; i++) {
    const token = head[i];
    if (token === "--confirm-full-round") { confirm = true; continue; }
    if (token === "--commit") { autoCommit = true; continue; }
    const name = typeof token === "string" && token.startsWith("--") ? token.slice(2) : "";
    const value = valueOf(i);
    if (!names.has(name)) { problems.push(`unknown argument ${token}`); if (value !== null) i++; continue; }
    if (values.has(name)) { problems.push(`duplicate argument ${token}`); if (value !== null) i++; continue; }
    if (value === null) { problems.push(`${token} needs a value`); continue; }
    values.set(name, value);
    i++;
  }
  for (const name of ["root", "spec", "log", "out", "input"]) if (!values.has(name) && !problems.some((entry) => entry.startsWith(`--${name} `))) problems.push(`missing --${name}`);
  if (command.length === 0) problems.push("missing -- <diagnostic command>");
  if (problems.length > 0) return { error: problems.join("; "), problems };
  return { root: values.get("root"), spec: values.get("spec"), log: values.get("log"), out: values.get("out"), input: values.get("input"), candidate: values.get("candidate") ?? null, base: values.get("base") ?? null, feature: values.get("feature") ?? null, confirm, autoCommit, command };
}

export function defaultDeps(rootInput) {
  const root = resolve(rootInput);
  const git = (args) => spawnSync("git", ["-C", root, ...args], { encoding: "utf8", timeout: 30000 });
  return {
    run: (script, args) => {
      const inProcess = runPreparedScriptInProcess(script, args, root);
      if (inProcess !== null) return inProcess;
      const r = spawnSync(process.execPath, [join(HERE, script), ...args], { encoding: "utf8", timeout: 600000, maxBuffer: 16 * 1024 * 1024 });
      return { status: r.status ?? 1, stdout: r.stdout ?? "", stderr: r.stderr ?? "" };
    },
    exists: (path) => existsSync(join(root, path)),
    priorRounds: (_root, featureId) => readPriorRounds(root, featureId),
    readText: (path) => readFileSync(join(root, path), "utf8"),
    writeText: (path, text) => { mkdirSync(dirname(join(root, path)), { recursive: true }); writeFileSync(join(root, path), text); },
    commit: ({ paths, messagePath }) => commitEvidencePaths({ root, paths, messagePath }),
    dirtyPaths: (_root, paths) => {
      const r = git(["status", "--porcelain", "--untracked-files=all", "--", ...paths]);
      if (r.status !== 0) throw new Error("git status failed");
      const changed = new Set(r.stdout.split("\n").filter(Boolean).map((line) => line.slice(3).replace(/^"|"$/gu, "")));
      return paths.filter((path) => changed.has(path));
    },
    head: () => { const r = git(["rev-parse", "HEAD"]); return r.status === 0 ? r.stdout.trim() : null; },
    resolveCommit: (_root, ref) => { const r = git(["rev-parse", "--verify", `${ref}^{commit}`]); return r.status === 0 ? r.stdout.trim() : null; },
    // B19: the candidate is the verb's own choice (the newest commit that is not evidence-only), the base the tail of the registered lineage. The followers are the commits between the
    // candidate and HEAD; they are admitted for the diagnostic by the producer's own classifier (the same one the producer applies), so the driver never accepts what the producer would refuse.
    pickCandidate: (_root, featureId) => {
      try {
        if (!featureId) return null;
        const manifest = JSON.parse(readFileSync(join(root, `specs/${featureId}/lifecycle.json`), "utf8"));
        const tail = criticDeltaTail(root, manifest), head = git(["rev-parse", "HEAD"]);
        if (!tail || head.status !== 0) return null;
        const chosen = criticDeltaCandidate({ root, featureId, head: head.stdout.trim() });
        if (!chosen.candidate || chosen.candidate === tail.commit) return null;
        const followers = chosen.passed.map((oid) => ({ oid, subject: git(["log", "-1", "--format=%s", oid]).stdout.trim() }));
        const evidenceOnly = followers.length === 0 || classifyEvidenceOnlyFollowers({ repoRoot: root, featureId, candidateCommit: chosen.candidate, headCommit: head.stdout.trim() }).ok === true;
        return { candidate: chosen.candidate, base: tail.commit, followers, evidenceOnly };
      } catch { return null; }
    },
    // B26: the configured Verify command, when a green receipt of exactly this candidate commit and tree exists (HEAD may be past it by evidence-only commits; the producer re-checks that).
    reusableVerifyCommand: (_root, candidate) => {
      try {
        const full = readConsumerVerifyConfiguration(root).fullCommand;
        const commit = git(["rev-parse", "--verify", `${candidate}^{commit}`]), tree = git(["rev-parse", `${candidate}^{tree}`]);
        if (typeof full !== "string" || commit.status !== 0 || tree.status !== 0) return null;
        const command = full.split(" ");
        return findReusableProductReceipt({ root, commit: commit.stdout.trim(), tree: tree.stdout.trim(), command, allowFollowers: true }) === null ? null : command;
      } catch { return null; }
    },
    // C73 G4b (4): the guardrails the producer derives over base..candidate (the diagnostic's own bound candidate) against the ones the diagnostic file holds. null = cannot decide (another evidence schema, an unreadable file,
    // a base that does not resolve): the preflight stays the judge then.
    guardrailGap: (_root, { out, base }) => {
      try {
        const value = JSON.parse(readFileSync(join(root, out), "utf8"));
        const commit = value?.candidate?.commit, resolved = git(["rev-parse", "--verify", `${base}^{commit}`]);
        if (value?.schema !== CRITIC_DIAGNOSTIC_SCHEMA || typeof commit !== "string" || resolved.status !== 0 || !Array.isArray(value.guardrails)) return null;
        const required = deriveRequiredCriticGuardrails({ root, candidate: commit, base: resolved.stdout.trim(), explicitGuardrails: [] }).paths;
        const held = value.guardrails.map((row) => row?.path).filter((path) => typeof path === "string");
        return { required, held, missing: required.filter((path) => !held.includes(path)) };
      } catch { return null; }
    },
  };
}

/**
 * C73 S4c (item 5, AC-264; Codex greenfield 070_15: the shell slice reached correction round 10 with no signal): the rounds the feature manifest registers, `[{ round, findings }]` in round order, read from the
 * committed lineage records (`course.reviewRound`, `findings`). `findings` is null when a record holds no finding list. Never throws; no manifest or no readable record is an empty list.
 */
export function readPriorRounds(root, featureId) {
  try {
    if (typeof featureId !== "string" || !/^[a-z0-9-]+$/u.test(featureId)) return [];
    const manifest = JSON.parse(readFileSync(join(root, "specs", featureId, "lifecycle.json"), "utf8"));
    const rounds = [];
    for (const entry of Array.isArray(manifest?.artifacts) ? manifest.artifacts : []) {
      if (entry?.class !== "candidate-evidence" || typeof entry.path !== "string" || !LINEAGE_FILE.test(entry.path)) continue;
      try {
        const record = JSON.parse(readFileSync(join(root, entry.path), "utf8"));
        const round = record?.course?.reviewRound;
        if (Number.isSafeInteger(round) && round >= 1) rounds.push({ round, findings: Array.isArray(record.findings) ? record.findings.length : null });
      } catch { /* an unreadable record is no round */ }
    }
    return rounds.sort((a, b) => a.round - b.round);
  } catch { return []; }
}

const NOTICE_OPTIONS = [
  "split the slice: a loop that keeps finding something new in one slice is usually a slice that is too large for one round",
  "a design review of the module: findings that move from one place to the next point at the module's design, not at its latest change",
  "a PO tile: the decision to continue, to narrow the criterion or to stop belongs to the PO, not to a further round",
];
/** The one notice of a round that opens at round 4 or later; null below that. Report only: nothing here stops, blocks or changes a round. */
function convergenceNotice(prior, slice = null) {
  const known = Array.isArray(prior) ? prior.filter((entry) => Number.isSafeInteger(entry?.round)) : [];
  const round = Math.max(0, ...known.map((entry) => entry.round)) + 1;
  if (round < CORRECTION_NOTICE_FROM_ROUND) return null;
  const findingsPerRound = known.map(({ round: number, findings }) => ({ round: number, findings: Number.isSafeInteger(findings) ? findings : null }));
  const unknown = findingsPerRound.filter((entry) => entry.findings === null).map((entry) => entry.round);
  const gap = unknown.length === 0 ? null : `no finding count is recorded for round ${unknown.join(", round ")}: its lineage record holds no finding list`;
  const perRound = findingsPerRound.map((entry) => `round ${entry.round}: ${entry.findings === null ? "not recorded" : `${entry.findings} finding${entry.findings === 1 ? "" : "s"}`}`).join("; ");
  return { round, slice, findingsPerRound, gap, options: NOTICE_OPTIONS, message: `this opens round ${round} on the feature (earlier rounds: ${perRound}). A correction loop this long rarely converges by another round; admitted options: ${NOTICE_OPTIONS.join(" | ")}. This is a notice, not a stop` };
}

// C73 G4b (3) / C74 W4b (S4c): the notice counts per slice (the feature course the rounds are registered on) and is shown once per round through `correctionNoticeOnce`, the one rule a module's further-attempt notice shares (lib/module-dispatch-scope.mjs).

const lastJson = (text) => {
  for (const line of String(text ?? "").split("\n").map((entry) => entry.trim()).filter(Boolean).reverse()) {
    try { const value = JSON.parse(line); if (value !== null && typeof value === "object") return value; } catch { /* not the JSON line */ }
  }
  return null;
};
const unique = (list) => [...new Set((Array.isArray(list) ? list : []).filter((entry) => typeof entry === "string" && entry !== ""))];
const pathList = (list) => Array.isArray(list) && list.length > 0 && list.every((entry) => typeof entry === "string" && entry !== "");
const featureOfSpec = (spec) => /^specs\/([A-Za-z0-9][A-Za-z0-9._-]*)\//u.exec(spec)?.[1] ?? null;

/** Never throws: an unexpected failure of any step is a typed refusal (exit 2), not a stack trace. */
export async function runCriticDeltaRound(options = {}) {
  try { return await driveCriticDeltaRound(options); }
  catch (error) { return { schema: DELTA_ROUND_SCHEMA, status: "refused", step: "unexpected", exitCode: 2, code: "CDR-UNEXPECTED", detail: `${String(error?.message ?? error).slice(0, 400)}; nothing was committed by this driver. Run it again; if it repeats, the message names the failing step`, next: [] }; }
}

/**
 * C73 G4b (4): the stable ONE-CALL entry of a delta round (the one `critic-round prepare --delta` is wired to): the same driver with the evidence commits made by the driver itself (`--commit`), so one call goes from the
 * correction commit to the printed Critic launch. Everything else is the driver's: the base comes from the registered lineage, the guardrails are checked before the registration, the Coordinator's judgment is never filled.
 */
export function prepareCriticDeltaRound({ argv, deps } = {}) {
  const list = Array.isArray(argv) ? argv : [];
  const split = list.indexOf("--");
  const head = split < 0 ? list : list.slice(0, split);
  const full = list.length === 1 || head.includes("--commit") ? list : [...head, "--commit", ...(split < 0 ? [] : list.slice(split))];
  return runCriticDeltaRound({ argv: full, deps });
}

async function driveCriticDeltaRound({ argv, deps } = {}) {
  let notice = null; // C73 S4c: set once the command line is valid; every later outcome of this driver carries it
  const result = (fields) => ({ schema: DELTA_ROUND_SCHEMA, ...fields, ...(notice === null ? {} : { convergenceNotice: notice }) });
  // C73 S4b (4): a lone --help (or -h) prints the usage and runs nothing.
  if (Array.isArray(argv) && argv.length === 1 && (argv[0] === "--help" || argv[0] === "-h")) return result({ status: "help", step: "arguments", exitCode: 0, detail: `usage: ${USAGE}; input shape (--input): ${DELTA_INPUT_SHAPE}`, inputShape: DELTA_INPUT_SHAPE, next: [`delta input shape (--input): ${DELTA_INPUT_SHAPE}`] });
  const args = parseArgv(argv ?? []);
  if (args.error) return result({ status: "refused", step: "arguments", exitCode: 2, detail: `${args.error}; usage: ${USAGE}`, problems: args.problems, next: [] });
  const { root, spec, log, out, input, candidate, base, feature, confirm, autoCommit, command } = args;
  const d = deps ?? defaultDeps(root);
  const slice = feature ?? featureOfSpec(spec);
  try { if (typeof d.priorRounds === "function") notice = correctionNoticeOnce(convergenceNotice(d.priorRounds(root, slice), slice), slice, d); } catch { notice = null; }
  const stop =(step, fields) => result({ status: "stopped", step, exitCode: 3, ...fields });
  // C31: the driver writes the message file itself (subject, blank line, trailers), so the printed command runs as it is and --commit needs nothing from the caller.
  const commitStep = (paths, message) => {
    if (typeof d.writeText === "function") d.writeText(MESSAGE_FILE, `${message}\n\n${TRAILERS.join("\n")}\n`);
    return { paths, message, trailers: TRAILERS, commands: [`git add -f -- ${paths.join(" ")}`, `git commit -F ${MESSAGE_FILE} -- ${paths.join(" ")}`] };
  };
  // Stops at an evidence commit (the default: this run commits nothing) or makes it itself (--commit) and goes on; null = committed, the chain continues.
  const commitOrStop = (stepName, paths, message) => {
    const step = commitStep(paths, message);
    const printed = [...step.commands, "then run this command again; this run commits nothing (add --commit to let the driver make the evidence commits itself, run the preflight and print the Critic launch)"];
    if (!autoCommit) return stop(stepName, { commitStep: step, next: printed });
    if (typeof d.commit !== "function") return stop(stepName, { code: "CDR-COMMIT-UNAVAILABLE", detail: "this run has no commit executor", commitStep: step, next: printed });
    const done = d.commit({ paths: step.paths, messagePath: MESSAGE_FILE });
    return done?.ok === true ? null : stop(stepName, { code: "CDR-COMMIT-FAILED", detail: `git did not take the evidence commit: ${String(done?.detail ?? "no detail").slice(0, 400)}`, commitStep: step, next: [...step.commands, "fix the cause named above and run this command again"] });
  };
  const featureArgs = feature === null ? [] : ["--feature", feature];

  // 1. the diagnostic
  let useBase = base;
  if (!d.exists(out)) {
    // B19/C31: without --candidate the driver chooses the candidate the verb will choose, and takes the base of the round from the registered lineage; with --base the producer derives the required guardrails
    // of the range itself, so the first round's guardrails are carried and no hand-assembled evidence is needed (CDP-EVIDENCE-MODE).
    let useCandidate = candidate, useCommand = command;
    const detached = (sha, diagnosticCommand) => {
      const checkout = `scratch/critic-candidate-${String(sha).replace(/[^a-z0-9]/giu, "").slice(0, 12)}`;
      return [
        `git worktree add --detach ${checkout} ${sha}`,
        `node <plugin-root>/scripts/critic-diagnostic-evidence.mjs --root ${checkout} --spec ${spec} --log ${log} --out ${out} --candidate ${sha}${useBase ? ` --base ${useBase}` : ""} -- ${diagnosticCommand.join(" ")}`,
        `copy ${log} and ${out} from ${checkout} into this checkout under the same paths (do not edit them), remove the checkout with git worktree remove --force ${checkout}, then run this command again: it resumes at the registration`,
      ];
    };
    if ((candidate === null || base === null) && typeof d.pickCandidate === "function") {
      const chosen = d.pickCandidate(root, feature ?? featureOfSpec(spec));
      if (chosen) {
        useBase = base ?? chosen.base ?? null;
        if (candidate === null) useCandidate = chosen.candidate;
        if (candidate === null && chosen.followers.length > 0 && chosen.evidenceOnly !== true) {
          return stop("candidate", {
            code: "CDR-FOLLOWERS-NOT-EVIDENCE-ONLY",
            detail: `${chosen.followers.length} commits follow the candidate: ${chosen.followers.map((entry) => entry.subject).join(", ")} (the candidate is ${String(chosen.candidate).slice(0, 12)}); the producer admits only evidence-only followers (a registration, the export of a consumed review), so it would refuse with CDI-DIRTY-CANDIDATE`,
            next: detached(chosen.candidate, command),
          });
        }
      }
    }
    // B26: the configured Verify command stands in for the caller's command only when a green receipt of exactly this candidate exists; the producer then derives the diagnostic from it and the suite does not run again.
    if (useCandidate !== null && typeof d.reusableVerifyCommand === "function") useCommand = d.reusableVerifyCommand(root, useCandidate) ?? command;
    const produced = d.run("critic-diagnostic-evidence.mjs", ["--root", root, "--spec", spec, "--log", log, "--out", out, ...(useCandidate ? ["--candidate", useCandidate] : []), ...(useBase ? ["--base", useBase] : []), "--", ...useCommand]);
    if (produced.status !== 0) {
      const text = `${produced.stderr}\n${produced.stdout}`.trim();
      if (/CDI-DIRTY-CANDIDATE/u.test(text)) {
        const sha = (useCandidate && d.resolveCommit(root, useCandidate)) || useCandidate || "<the candidate commit>";
        return stop("diagnostic", { code: "CDI-DIRTY-CANDIDATE", detail: text.split("\n")[0], next: detached(sha, useCommand) });
      }
      return stop("diagnostic", { code: /^([A-Z][A-Z0-9]*(?:-[A-Z0-9]+)+)/u.exec(text)?.[1] ?? "CDR-DIAGNOSTIC", detail: text.slice(0, 600), next: ["fix the cause named above and run this command again"] });
    }
  }

  // C73 G4b (4) (AGY AG7b, CDP-EVIDENCE-MODE): the diagnostic, produced now or found, is compared with the guardrails the preflight will require over the base..candidate range BEFORE it is registered, so a file that lacks one
  // costs no evidence commit: the driver stops here and names the one call that repeats the round with new evidence names. The base is the command line's, else the registered lineage's; without a base nothing can be derived and the preflight stays the judge.
  if (typeof d.guardrailGap === "function") {
    let gapBase = useBase;
    if (gapBase === null && typeof d.pickCandidate === "function") { try { gapBase = d.pickCandidate(root, slice)?.base ?? null; } catch { gapBase = null; } }
    let gap = null;
    if (gapBase !== null) { try { gap = d.guardrailGap(root, { out, base: gapBase }); } catch { gap = null; } }
    if (gap !== null && Array.isArray(gap.missing) && gap.missing.length > 0) {
      const fresh = (path, ending) => path.replace(new RegExp(`\\.${ending}$`, "u"), `-2.${ending}`);
      return stop("diagnostic", {
        code: "CDR-DIAGNOSTIC-GUARDRAILS", missing: gap.missing, held: Array.isArray(gap.held) ? gap.held : [],
        detail: `${out} lacks the required guardrail(s) ${gap.missing.join(", ")} (the list over ${gapBase}..the candidate is ${Array.isArray(gap.required) ? gap.required.join(", ") : "not known"}); nothing was registered or committed`,
        next: [`evidence is never overwritten, so repeat the round once with new evidence names and the base; the producer then derives every required guardrail itself: node <plugin-root>/scripts/critic-delta-round.mjs --root ${root} --spec ${spec} --log ${fresh(log, "log")} --out ${fresh(out, "json")} --input ${input} --base ${gapBase}${candidate === null ? "" : ` --candidate ${candidate}`} --commit -- ${command.join(" ")}`],
      });
    }
  }

  // 2/3. the registration and its evidence commit
  const registered = d.run("register-feature-package.mjs", ["--root", root, "--add-diagnostic-evidence", out]);
  const reg = lastJson(registered.stdout);
  if (reg === null || reg.status === "refused" || registered.status !== 0) {
    return stop("register-diagnostic", { code: reg?.code ?? "CDR-REGISTER", detail: String(reg?.reason ?? registered.stderr ?? "").slice(0, 600), next: ["fix the cause named above and run this command again"] });
  }
  // A typed refusal naming the missing key and the file whose step answered with it (exit 2): a malformed answer is never a stack trace.
  const malformed = (step, code, file, missing, what, problems = undefined) => result({ status: "refused", step, exitCode: 2, code, file, missing, ...(problems === undefined ? {} : { problems }), detail: `${what} has no usable ${missing.join(", ")} (file ${file})${problems === undefined ? "" : `: ${problems.join("; ")}`}`, next: [`repair ${file} or the verb output named above and run this command again; nothing was committed by this driver`] });
  if (reg.status === "diagnostic-added" ? !pathList(reg.commitPaths) : typeof reg.manifestPath !== "string") {
    return malformed("register-diagnostic", "CDR-REGISTRATION-MALFORMED", out, [reg.status === "diagnostic-added" ? "commitPaths" : "manifestPath"], "the diagnostic registration answer");
  }
  // Just registered: the manifest, the artifact and the log are all uncommitted by definition. On a rerun only the artifact and the log decide:
  // the manifest is dirty again after a later delta request, which belongs to the request commit and not to this one.
  const evidenceDirty = reg.status === "diagnostic-added" ? [] : d.dirtyPaths(root, [out, log]);
  const diagnosticPending = reg.status === "diagnostic-added" ? unique(reg.commitPaths) : unique(evidenceDirty.length > 0 ? [reg.manifestPath, ...evidenceDirty] : []);
  if (diagnosticPending.length > 0) {
    const stopped = commitOrStop("commit-diagnostic", diagnosticPending, "chore(evidence): register the Critic diagnostic of the correction commit");
    if (stopped !== null) return stopped;
  }

  // 4/5. the input file and the Coordinator's two judgments
  let skeletonWrittenNow = false, skeletonAnswer = null;
  if (!d.exists(input)) {
    const written = lastJson(d.run("register-feature-package.mjs", ["--root", root, "--write-delta-skeleton", input, ...featureArgs]).stdout);
    if (written?.status !== "delta-skeleton-written") {
      return stop("skeleton", { code: written?.code ?? "CDR-SKELETON", detail: String(written?.reason ?? "the delta input skeleton could not be written").slice(0, 600), next: ["fix the cause named above and run this command again"] });
    }
    skeletonWrittenNow = true;
    skeletonAnswer = written;
  }
  let values;
  try { values = JSON.parse(d.readText(input)); } catch { values = null; }
  if (values === null || typeof values !== "object" || Array.isArray(values)) {
    return stop("judgment", { code: "CDR-INPUT-UNREADABLE", detail: `${input} is not a JSON object`, missing: [...JUDGMENT_FIELDS], example: DELTA_INPUT_SHAPE, next: [`repair ${input} using the expected shape (complete minimal example: ${DELTA_INPUT_SHAPE})`] });
  }
  // C73 S4b (4): the input file is validated whole, so one run names every shape problem together with the judgment fields that are still open (the verb reads the same rules one run at a time).
  const mapOf = values.pathInvariantMap;
  const shapeProblems = [];
  if (Object.hasOwn(values, "pathInvariantMap") && (mapOf === null || typeof mapOf !== "object" || Array.isArray(mapOf) || !Object.values(mapOf).every((ids) => Array.isArray(ids) && ids.every((id) => typeof id === "string" && id !== "")))) {
    shapeProblems.push({ field: "pathInvariantMap", problem: `must be an object that maps a changed path to a list of invariant id strings, for example ${DELTA_INPUT_SHAPE}` });
  }
  for (const key of Object.keys(values)) if (!INPUT_KEYS.includes(key)) shapeProblems.push({ field: key, problem: `is not a key of the delta input (allowed: ${INPUT_KEYS.join(", ")})` });
  if (Object.hasOwn(values, "changedBehaviorClaims") && !(Array.isArray(values.changedBehaviorClaims) && values.changedBehaviorClaims.length > 0 && values.changedBehaviorClaims.every((claim) => typeof claim === "string" && claim !== ""))) shapeProblems.push({ field: "changedBehaviorClaims", problem: "must be a non-empty array of bare criterion/invariant IDs (e.g. [\"AC-1\"]) when given, or omit this key to auto-derive it from pathInvariantMap" });
  if (Object.hasOwn(values, "trustBoundaryChanged") && typeof values.trustBoundaryChanged !== "boolean") shapeProblems.push({ field: "trustBoundaryChanged", problem: "must be true or false when present (it is ignored)" });
  const missingJudgment = JUDGMENT_FIELDS.filter((field) => typeof values[field] !== "boolean");
  if (shapeProblems.length > 0) {
    const all = [...shapeProblems, ...missingJudgment.map((field) => ({ field, problem: "must be true or false (the Coordinator's judgment, never filled by this driver)" }))];
    return {
      ...malformed("input", "CDR-INPUT-MALFORMED", input, [...new Set(all.map((entry) => entry.field))], "the input file", all.map((entry) => `${entry.field} ${entry.problem}`)),
      example: DELTA_INPUT_SHAPE,
      next: [`repair ${input} using the expected shape (complete minimal example: ${DELTA_INPUT_SHAPE}) and run this command again; nothing was committed by this driver`],
    };
  }
  if (missingJudgment.length > 0) {
    // C73 S4d (2): a skeleton this run wrote is summarised from the file itself: the entries the verb pre-filled (an earlier round of the course, else the owning module) and the paths that still need the Coordinator's ids.
    const skeletonEntries = skeletonWrittenNow && mapOf !== null && typeof mapOf === "object" ? Object.entries(mapOf) : null;
    const evidenceFolder = `specs/${feature ?? featureOfSpec(spec)}/evidence/`;
    // C73 G4b (2): when the verb's own answer carries the paths it could not map and the paths new since the previous round, the summary takes them from it (exact); otherwise from the file (approximate).
    const answered = Array.isArray(skeletonAnswer?.unmappedPaths) ? skeletonAnswer.unmappedPaths : null;
    const skeleton = skeletonEntries === null ? null : { paths: skeletonEntries.length, prefilled: skeletonEntries.filter(([, ids]) => ids.length > 0).length,
      needIds: answered ?? skeletonEntries.filter(([path, ids]) => ids.length === 0 && !path.startsWith(evidenceFolder)).map(([path]) => path), underEvidenceFolder: skeletonEntries.filter(([path, ids]) => ids.length === 0 && path.startsWith(evidenceFolder)).length,
      ...(skeletonAnswer?.newSincePreviousRound === undefined ? {} : { newSincePreviousRound: skeletonAnswer.newSincePreviousRound }) };
    const repairCommand = `node <plugin-root>/scripts/critic-delta-round.mjs --root ${root} --spec ${spec} --log ${log} --out ${out} --input ${input}${candidate === null ? "" : ` --candidate ${candidate}`}${base === null ? "" : ` --base ${base}`}${feature === null ? "" : ` --feature ${feature}`}${confirm ? " --confirm-full-round" : ""}${autoCommit ? " --commit" : ""} -- ${command.join(" ")}`;
    const needIdsGuidance = Array.isArray(skeleton?.needIds) && skeleton.needIds.length > 0
      ? `give every changed behaviour path its invariant ids in pathInvariantMap (paths still needing ids: ${skeleton.needIds.join(", ")}), then run this command again: ${repairCommand}`
      : `give every changed behaviour path its invariant ids in pathInvariantMap (the verb names the ones still missing in the next run), then run this command again: ${repairCommand}`;
    return stop("judgment", {
      ...(skeleton === null ? {} : { skeleton }),
      code: "CDR-JUDGMENT-MISSING", missing: missingJudgment, example: DELTA_INPUT_SHAPE, repairCommand,
      detail: `${input} has no boolean value for ${missingJudgment.join(", ")}`,
      next: [`set ${missingJudgment.join(" and ")} in ${input} yourself: they are the Coordinator's judgment and this driver never fills or defaults them. Complete example of the input (every required key; the values are placeholders for your own judgment, not defaults): ${DELTA_INPUT_SHAPE}`, "impactAmbiguous true makes the next round a FULL round over the whole feature range (the verb asks for --confirm-full-round)", needIdsGuidance],
    });
  }

  // 6/7. the delta request and its evidence commit
  const addRequest = () => d.run("register-feature-package.mjs", ["--root", root, "--add-delta-request", input, ...(confirm ? ["--confirm-full-round"] : []), ...featureArgs]);
  let added = addRequest();
  let request = lastJson(added.stdout);
  // C44: the evidence artifacts the Pipeline itself wrote under the feature's evidence folder carry one fixed id, filled by the driver, so the caller never invents ids for them; a source path
  // still needs the caller's own ids. The judgment fields and every other key of the input stay exactly as the caller wrote them.
  if (request?.code === "FPR-DELTA-INVARIANT-UNKNOWN" && typeof d.writeText === "function") {
    const evidenceDir = `specs/${feature ?? featureOfSpec(spec)}/evidence/`;
    const owned = unique(request.missingPaths).filter((path) => path === log || path === out || (path.startsWith(evidenceDir) && !path.slice(evidenceDir.length).includes("/") && /\.(?:json|log|txt)$/u.test(path)));
    if (owned.length > 0) {
      d.writeText(input, `${JSON.stringify({ ...values, pathInvariantMap: { ...(values.pathInvariantMap ?? {}), ...Object.fromEntries(owned.map((path) => [path, [PIPELINE_EVIDENCE_INVARIANT]])) } }, null, 2)}\n`);
      added = addRequest();
      request = lastJson(added.stdout);
    }
  }
  if (request === null || request.status === "refused") {
    const code = request?.code ?? "CDR-DELTA-REQUEST";
    if (code === "FPR-DELTA-INVARIANT-UNKNOWN") {
      const missing = unique(request.missingPaths);
      return stop("invariant-ids", { code, missing, example: DELTA_INPUT_SHAPE, detail: String(request.reason ?? "").slice(0, 600), next: [`add an invariant id for each of these paths to pathInvariantMap in ${input}, each as "<path>": ["<id>"] (letters, digits, dot, underscore, hyphen; example: ${DELTA_INPUT_SHAPE}); this driver never invents one: ${missing.join(", ")}`, "then run this command again"] });
    }
    if (code === "FPR-DELTA-FULL-ROUND-UNCONFIRMED") {
      return stop("full-round-unconfirmed", { code, detail: String(request.reason ?? "").slice(0, 600), next: [`impactAmbiguous is true in ${input}: the next round is a FULL round and the value cannot be taken back`, "if that is meant, run this command again with --confirm-full-round; otherwise set impactAmbiguous to false in the input"] });
    }
    return stop("delta-request", { code, detail: String(request?.reason ?? added.stderr ?? "").slice(0, 600), missing: unique(request?.missingPaths), next: ["fix the cause named above and run this command again"] });
  }
  if (request.status !== "delta-request-added" && request.status !== "already-registered") return malformed("delta-request", "CDR-REQUEST-MALFORMED", input, ["status"], "the delta request answer");
  const requestKeys = request.status === "delta-request-added" ? (pathList(request.commitPaths) ? [] : ["commitPaths"]) : ["manifestPath", "deltaRequestPath"].filter((key) => typeof request[key] !== "string" || request[key] === "");
  if (requestKeys.length > 0) return malformed("delta-request", "CDR-REQUEST-MALFORMED", input, requestKeys, "the delta request answer");
  const requestPaths = request.status === "delta-request-added" ? unique(request.commitPaths) : unique([request.manifestPath, request.deltaRequestPath]);
  const requestPending = request.status === "delta-request-added" ? requestPaths : d.dirtyPaths(root, requestPaths);
  if (requestPending.length > 0) {
    const stopped = commitOrStop("commit-delta-request", requestPending, request.commitMessageHint ?? "chore(evidence): register the Critic delta request");
    if (stopped !== null) return stopped;
  }

  // 8. the dispatch preflight, with the arguments the verb printed and the real registration commit
  const printed = Array.isArray(request.preflight?.arguments) ? request.preflight.arguments : [];
  const head = d.head(root);
  if (printed.length === 0 || !head) {
    return stop("preflight", { code: "CDR-PREFLIGHT-ARGUMENTS", detail: "the registered request printed no preflight arguments, or HEAD is unreadable", next: [`run critic-dispatch-preflight.mjs --root ${root} --spec ${spec} --evidence ${out} --delta-request ${request.deltaRequestPath ?? "<the request path>"} --registration-commit <the request commit> with --base and --candidate of the request`] });
  }
  const filled = printed.map((arg) => (arg === "<root>" ? root : /^<the registered diagnostic evidence path/u.test(arg) ? out : /^<the commit that contains/u.test(arg) ? head : arg));
  const preflight = d.run("critic-dispatch-preflight.mjs", filled);
  const body = lastJson(preflight.stdout);
  // C44: the last thing printed is the exact Critic launch of this narrow delta round (one Critic, the range of the request). The model id is the dispatcher's; the review tier runs at effort high.
  // The flags are the ones the preflight just ran with (the verb takes the same --spec, --base, --candidate, --evidence, --registration-commit and --delta-request), filtered to those the verb accepts; the effort is max
  // only when the preflight found a touched critical zone (the verb then refuses a lower effort).
  const takes = new Set(["--root", "--spec", "--base", "--candidate", "--evidence", "--guardrail", "--registration-commit", "--delta-request", "--task-id"]);
  const carried = [];
  for (let i = 0; i < filled.length; i++) if (takes.has(filled[i]) && typeof filled[i + 1] === "string" && !filled[i + 1].startsWith("--")) { carried.push(filled[i], filled[i + 1]); i++; }
  const flagValue = (flag) => carried[carried.indexOf(flag) + 1];
  const launch = preflight.status === 0 && /^[a-f0-9]{40,64}$/u.test(String(flagValue("--base"))) && /^[a-f0-9]{40,64}$/u.test(String(flagValue("--candidate")))
    ? `node <plugin-root>/scripts/prepare-dispatch.mjs critic-round prepare ${carried.join(" ")} --model-id <model id of the ${body?.criticHighRisk ? "high-risk" : "review"} tier> --effort ${body?.criticHighRisk ? "max" : "high"}` : null;
  return result({ status: preflight.status === 0 ? "complete" : "stopped", step: "preflight", exitCode: preflight.status === 0 ? 0 : preflight.status, preflight: body, detail: preflight.status === 0 ? null : String(preflight.stderr || preflight.stdout).slice(0, 600), ...(launch === null ? {} : { launch }), next: launch === null ? [] : [launch] });
}

if (isDirectInvocation(import.meta.url)) {
  const outcome = await runCriticDeltaRound({ argv: process.argv.slice(2) });
  if (outcome.convergenceNotice) console.error(`NOTICE: ${outcome.convergenceNotice.message}`);
  for (const line of outcome.next ?? []) console.error(`NEXT: ${line}`);
  console.log(JSON.stringify(outcome));
  process.exitCode = outcome.exitCode;
}
