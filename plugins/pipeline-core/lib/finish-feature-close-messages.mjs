// SPDX-License-Identifier: SUL-1.0
// Helpers moved out of scripts/finish-feature.mjs without a behaviour change (C66 FFS): the dirty-tree route text of the one-shot close, the close commit facts and the evidence follow-up commit,
// the closed-local status facts (C66 CM) and the stop-free evidence writers (released rounds, dispatch projection, gate changes). Everything the closure of the close used to supply is an explicit parameter.
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { listReleasedPacketsForFeature } from "./critic-packet-release.mjs";
import { resolveGitCommonDir } from "./po-key-directory.mjs";
import { closeDispatchProjectionBytes, projectCloseDispatches, readCloseDispatchInputs } from "./durable-evidence.mjs";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { armWriterCommitCapability, writerCommitSteps } from "./writer-commit-capability.mjs";
import { featureStatusVocabulary, isValidAcceptanceNote, readAcceptanceRecord, validateOneShotOpenChecks } from "./close-acceptance-record.mjs";
import { prepareCloseAuditFollowUp } from "./audit-proof-collection.mjs";
import { featureRangeBase, isEvidencePath, parseCommitPaths } from "./close-commit-split.mjs";
import { BROWSER_REPORT_RE, acceptanceQualityGaps, isExecutedBrowserReport, isExecutedBrowserReportBytes, readmeSkeletonOpen } from "./close-quality-readback.mjs";
import { parseYaml } from "./yaml-lite.mjs";
import { applyOrphanDescriptorArchive, planOrphanDescriptorArchive } from "./session-cleanup-recovery.mjs";
import { invokingRunnerFromEnv, resolveOwnSessionDescriptor } from "./own-session-descriptor.mjs";
import { readProjectBranchModel } from "./pr-merge-core.mjs";
import { remoteCommit } from "./push-prepare-core.mjs";
import { spawnSyncClosed } from "./sync-process.mjs";
import { onboardingRuntimeScaffoldPaths, onboardingScaffoldPaths } from "./onboarding-scaffold-paths.mjs";

// C73 S5a (AGY greenfield 2026-11-30): the run files the Pipeline writes ITSELF and writes again, measured: the proof-wait Stop check's once-per-proof marker (hooks/proof-wait-stop-check.mjs, under .agent-pipeline/ on Codex and
// Antigravity, under .claude/ on Claude) and the Verify result an earlier step of the close wrote (evidence/verify-candidate.json). Untracked, they stopped the close as foreign dirt and the agent moved them by hand. ONE place names them:
// the clean-tree route below tells the exact cleanup, and the close's rerun holds them out of the Verify's tree and gives them back (isCloseHeldOutput). Anything else, a lookalike included, stays foreign.
const TRANSIENT_RUN_FILE = /^(?:\.agent-pipeline|\.claude)\/\.proof-wait-stop-[A-Za-z0-9._-]+\.json$|^evidence\/verify-candidate\.json$/u;
export const isPipelineTransientRunFile = (path) => typeof path === "string" && TRANSIENT_RUN_FILE.test(path);
// C114 P0-1: onboarding/runtime scaffold files that belong in the initial scaffold commit and must never be moved/deleted via `mv`.
const UNTRACKED_SCAFFOLD_PATHS = Object.freeze(new Set([
  ".claude/settings.json",
  ...onboardingScaffoldPaths(),
  ...onboardingRuntimeScaffoldPaths(),
]));
const PROTECTED_RUNTIME_SCAFFOLD_PATHS = Object.freeze(new Set([
  ".claude/settings.json",
  ...onboardingRuntimeScaffoldPaths(),
]));
export const isOnboardingScaffoldPath = (path) => typeof path === "string" && UNTRACKED_SCAFFOLD_PATHS.has(path);

/**
 * C114 P0-1: warn BEFORE Critic Round 1 when onboarding/runtime scaffold files (`.claude/settings.json`,
 * `.codex/*`, `telemetry/costs.md`, etc.) are still untracked so they are committed before Critic rather
 * than causing ONESHOT-VERIFY-RED at close or breaking Critic carry-forward afterwards.
 */
export function untrackedOnboardingScaffoldWarning({ root, runner }) {
  try {
    if (typeof runner !== "function") return null;
    const untracked = dirtyEntriesRead(runner)
      .filter(({ untracked: isNew, path }) => isNew && isOnboardingScaffoldPath(path))
      .map(({ path }) => path)
      .sort();
    if (untracked.length === 0) return null;
    const hasRuntime = untracked.some((path) => PROTECTED_RUNTIME_SCAFFOLD_PATHS.has(path));
    return {
      code: "PREP-UNTRACKED-SCAFFOLD-BEFORE-CRITIC",
      message: `Untracked onboarding/runtime scaffold file(s) found (${untracked.join(", ")}): commit them BEFORE running Critic (`
        + `\`git add -- ${untracked.join(" ")}\` and \`git commit -m "chore(pipeline): commit onboarding scaffold" --trailer "AI-Assisted: true" --trailer "Dispatch: stage-0 (elephant)"\`). `
        + `Leaving them untracked causes ONESHOT-VERIFY-RED at close${hasRuntime ? ", the guard blocks moving .claude/settings.json, and committing .claude/settings.json or .codex/* after Critic ends Critic carry-forward (VEP-CVL-CARRY-CONTENT-CHANGED)" : ""}.`,
    };
  } catch { return null; }
}

// C30G-D2 (AC-108): ONE ordered route for every stop whose repair needs a CLEAN tree (a PO signature, an owned commit, a Verify of the committed candidate).
// A person who followed the old text ("commit them or move them") was sent into a hand edit of evidence. Null on a clean tree, so the plain repair stays as it was.
// C73 G3 (item 4, F:125): every dirty path is named WITH its kind, so the one file that makes the tree dirty is found without a `git status`: `untracked docs/draft.md`, `modified src/a.js`, `deleted src/b.js`.
const dirtyEntriesRead = (runner) => { const porcelain = runner("git", ["status", "--porcelain=v1", "--untracked-files=all"]); return porcelain?.status === 0 ? String(porcelain.stdout ?? "").split("\n").filter((line) => line !== "").map((line) => ({ untracked: line.startsWith("??"), kind: line.startsWith("??") ? "untracked" : line.slice(0, 2).includes("D") ? "deleted" : "modified", path: line.slice(3) })) : []; };
const named = (entries) => entries.slice(0, 8).map(({ kind, path }) => `${kind} ${path}`).join(", ") + (entries.length > 8 ? ", ..." : "");
/** The dirty paths with their kinds (at most 8), or null on a clean tree: the file a "status dirty" Verify stop names in its reason. */
export const dirtyNamesOf = (runner) => { const entries = dirtyEntriesRead(runner); return entries.length === 0 ? null : named(entries); };
export function cleanTreeRouteOf({ runner, root, stateWriter, refuses, sign = null, then }) {
  const entries = dirtyEntriesRead(runner);
  const transientEntries = entries.filter(({ untracked, path }) => untracked && isPipelineTransientRunFile(path)); const transient = transientEntries.map(({ path }) => path);
  const scaffoldEntries = entries.filter(({ untracked, path }) => untracked && !transient.includes(path) && PROTECTED_RUNTIME_SCAFFOLD_PATHS.has(path)); const scaffold = scaffoldEntries.map(({ path }) => path);
  const dirtyEntries = entries.filter(({ path }) => !transient.includes(path) && !scaffold.includes(path)); const dirty = dirtyEntries.map(({ path }) => path);
  if (dirty.length === 0 && transient.length === 0 && scaffold.length === 0) return null;
  const steps = [];
  if (transient.length > 0) steps.push(`(${steps.length + 1}) the Pipeline's own run files ${transient.join(", ")} are untracked records it writes itself and writes again (a proof-wait stop marker, an earlier Verify result): move exactly these out of the work tree (into scratch/, for example), never commit them`);
  if (scaffold.length > 0) steps.push(`(${steps.length + 1}) the untracked onboarding/runtime scaffold file(s) ${scaffold.join(", ")} must NOT be moved or deleted (the guard blocks moving .claude/settings.json): commit them with \`git add -- ${scaffold.join(" ")}\` and \`git commit -m "chore(pipeline): commit onboarding scaffold" --trailer "AI-Assisted: true" --trailer "Dispatch: stage-0 (elephant)"\` (if Critic already reviewed this feature, run a quick Critic delta round afterwards because runtime config changes end carry-forward)`);
  if (dirty.length > 0) steps.push(`(${steps.length + 1}) the Pipeline's own outputs go in with node ${join(dirname(stateWriter), "commit-pipeline-owned.mjs")} --root ${root} --agent (when it refuses with CPO-MANIFEST-EVIDENCE or CPO-FOREIGN-CHANGES, its result carries the repair to follow, git restore for a deleted or modified tracked file), everything else is moved out of the work tree, never deleted`);
  if (sign !== null) steps.push(`(${steps.length + 1}) ${sign} (the signature is made on the clean tree at the current HEAD: commit nothing between the signature and its command)`);
  steps.push(`(${steps.length + 1}) ${then}`);
  const all = [...transientEntries, ...scaffoldEntries, ...dirtyEntries];
  return `the work tree has ${all.length} uncommitted path(s) (${named(all)}) and ${refuses} refuses a dirty tree, so in this order: ${steps.join("; ")}`;
}

// The uncommitted paths under `pathspecs`, and the one commit that publishes them (armed for the protected ones). Not rawGit: its trim() would eat the leading space of the first " M" status entry.
export function commitPaths({ runner, root, rerunText, sha256Hex, pathspecs, message, only = () => true }) {
  const status = runner("git", ["status", "--porcelain=v1", "-z", "--untracked-files=all", "--", ...pathspecs]);
  const tokens = (status?.status === 0 ? String(status.stdout ?? "") : "").split("\0").filter((token) => token !== "");
  const paths = []; for (let index = 0; index < tokens.length; index += 1) { const code = tokens[index].slice(0, 2); if (only(tokens[index].slice(3))) paths.push(tokens[index].slice(3)); if (/[RC]/u.test(code)) index += 1; }
  paths.sort();
  let armed = null;
  if (paths.length > 0) {
    try { armed = armWriterCommitCapability({ rootDir: root, writer: "finish-feature.mjs --one-shot", rerun: rerunText, files: paths.filter((path) => existsSync(resolve(root, path))).map((path) => ({ path, sha256: sha256Hex(readFileSync(resolve(root, path))) })) }); } catch { armed = null; }
  }
  return { paths, excluded: armed?.excluded ?? [], capability: armed?.id ?? null, message, steps: paths.length > 0 ? writerCommitSteps(paths, message) : [] };
}

// C31-B4 (lane L6 stage 1): at closed-local the final Verify and the security verdict the close just recorded go into the bundle as the typed evidence follow-up.
// C31-B8 (PO decision 2026-11-19): the close commits exactly those files itself, with the writer's own commit facts (commitOf: paths, subject, capability armed for a protected path) and the standard
// trailers. The paths are the ones the writer just wrote; a rerun at the same HEAD (the list exists, the commit does not) derives them from git, limited to the names the writer gives its files.
// Never blocks, nothing stored: a refused commit is `written-uncommitted` with the typed reason and the printed steps, and the next call derives it again from git.
const FOLLOWUP_FILE = /\/proofs\/(?:follow-up(?:-[0-9]{3})?|[0-9]{3}-[a-z0-9-]+)\.json$/u;
export function closeFollowUpOf({ root, closedFeatureId, runner, rawGit, common, commitOf, failedText }) {
  let written;
  try { written = prepareCloseAuditFollowUp({ root, featureId: closedFeatureId, approvedCommit: rawGit(["rev-parse", "HEAD"]), common: common() }); } catch (error) { return { status: "unavailable", code: String(error?.code ?? "AB-FOLLOWUP").slice(0, 60) }; }
  if (typeof written.bundleDir !== "string") return { status: written.status };
  const exact = written.status === "written" ? new Set(written.files.map((file) => file.path)) : null;
  const commit = commitOf(exact === null ? [`${written.bundleDir}/proofs`] : [...exact], `chore(close): add the evidence follow-up of feature ${closedFeatureId}`, (path) => (exact === null ? FOLLOWUP_FILE.test(path) : exact.has(path)));
  const facts = { bundleDir: written.bundleDir, ...(written.files === undefined ? {} : { files: written.files }) };
  if (commit.paths.length === 0) return { status: written.status, ...facts };
  const added = runner("git", ["add", "--", ...commit.paths]);
  const made = added?.status === 0 ? runner("git", ["commit", "-q", "-m", commit.message, "--trailer", "AI-Assisted: true", "--trailer", "Dispatch: stage-0 (elephant)", "--", ...commit.paths]) : added;
  if (made?.status === 0) { const { steps, ...committed } = commit; return { status: "committed", ...facts, commit: committed }; }
  runner("git", ["reset", "-q", "--", ...commit.paths]);
  return { status: "written-uncommitted", ...facts, code: "AB-FOLLOWUP-COMMIT-REFUSED", reason: `git refused the follow-up commit (${failedText(made).slice(0, 300)}); the files are written and kept: run followUp.commit.steps, then pushEvidence.`, commit };
}

// C22B (CGR-13, CGF-12): the three statuses read from what exists: the coordinator's phase, the acceptance record and the fact that this close never pushes.
export function readCloseStatus({ root, closedFeatureId, phase }) {
  let acceptance = null; try { acceptance = readAcceptanceRecord(root, closedFeatureId); } catch { acceptance = null; }
  const closeStatus = { technicalClose: { status: phase, source: "close coordinator phase" },
    productAcceptance: acceptance === null ? { status: "not-recorded", source: "the feature's acceptance record" } : { status: "recorded", candidate: acceptance.candidate, openChecks: acceptance.openChecks, basis: acceptance.basis, source: acceptance.path },
    push: { status: "not-done-by-the-close", source: "the close never pushes; publication and push are separate human-gated steps" } };
  // C28: the same four-fact vocabulary the State inspector prints (a closed feature: the acceptance names the candidate it was given for, so no HEAD comparison).
  let closedPackageState = null; try { const value = JSON.parse(readFileSync(resolve(root, `specs/${closedFeatureId}/lifecycle.json`), "utf8")).state; closedPackageState = typeof value === "string" ? value : null; } catch { closedPackageState = null; }
  closeStatus.statuses = featureStatusVocabulary({ packageState: closedPackageState, closed: true, acceptedCandidate: acceptance?.candidate ?? null });
  return { acceptance, closeStatus };
}

// R9: a project with a remote whose calibration still says local-only. Named here, never fixed here. C28-ONBOARDING-QUESTIONS: the push setup offers the switch as its own agent step and the push continues in the same feature (the Critic carry admits exactly that one-token commit).
export function readRepositoryModeFacts({ root, rawGit, declaredRepositoryModeFn }) {
  let declaredMode = null; try { declaredMode = declaredRepositoryModeFn(root)?.mode ?? null; } catch { declaredMode = null; }
  const remotes = declaredMode === "local-only" ? String(rawGit(["remote"]) ?? "").split(/\r?\n/u).map((line) => line.trim()).filter(Boolean) : [];
  const repositoryMode = remotes.length === 0 ? null : { declared: "local-only", remotes, status: "calibration-behind-the-remote", next: "Correct it before the push, in this same feature, as its own commit with repository-mode-promote.mjs --root <repo> --to remote-tracked (push-init names the step; no signature): the Critic carry admits exactly that one-token change, and Verify runs again on the new HEAD." };
  // C66-CM F17: a local-only project with no remote at all is not an error; the close says so and names the way to a remote.
  const remoteSetup = declaredMode === "local-only" && remotes.length === 0 ? { declared: "local-only", status: "no-remote-yet", next: "in this order: (1) add a remote (git remote add <name> <url>); (2) promote the calibration with repository-mode-promote.mjs --root <repo> --to remote-tracked (no signature) and commit that one-token change in its own commit; (3) run the security scan with the remote present (security-scan.mjs); (4) run push-init, which prepares the push approval (it asks for the transport, so know whether you push over SSH or a credential helper first). The whole flow with the exact commands is docs/push-release-flow.md (the plugin's skills/pipeline-start/references/push-approval.md for the approval step); nothing here is signed or pushed." } : null; // C73 G3 (item 8): the chain in the order an agent otherwise assembled from five reads (AGY 1277-1319)
  return { remotes, repositoryMode, remoteSetup };
}

// C74 W4b (F:127): the push target reader lives in the import-free lib/push-destination-policy.mjs (push-init.mjs is a kernel file); the close reads it from here.
export { readPushTargetFacts } from "./push-destination-policy.mjs";

export function enrichPrFlowPushTarget(root, target, rawGit) {
  if (target?.status !== "configured" || readProjectBranchModel(root) !== "pr-flow") return target;
  const prefix = typeof target.remote === "string" && target.remote !== "" ? `refs/remotes/${target.remote}/` : null;
  const sym = prefix !== null && typeof rawGit === "function" ? rawGit(["symbolic-ref", "--quiet", `${prefix}HEAD`]) : null;
  const branch = typeof sym === "string" && prefix !== null && sym.startsWith(prefix) ? sym.slice(prefix.length) : null;
  const defaultBase = (branch !== null && branch !== "" && !branch.startsWith("refs/") ? normalizePushDestination(branch) : null) ?? "refs/heads/main";
  if (target.destination === defaultBase) return target;
  return {
    ...target,
    branchModel: "pr-flow",
    prMergeCommand: `${target.command} --pr-merge --pr-base ${defaultBase} --merge-method merge --delete-remote-branch true`,
  };
}

// C42 (Bank-Audit trail): export a sanitized index of released/superseded Critic packets for this feature so auditors see discarded rounds in the bundle's evidenceIndex.
// C67-TD T22: returns the written path (the audit request names it so the bundle carries it) or null.
export function writeReleasedRoundsRecord({ root, evidenceDir, featureId, writeRepoJson }) {
  try {
    const commonDir = resolveGitCommonDir(root);
    const releasedRounds = commonDir === null ? [] : listReleasedPacketsForFeature({ controlRoot: join(commonDir, "agent-pipeline", "critic-packets"), featureId });
    if (releasedRounds.length > 0) {
      return writeRepoJson(root, `${evidenceDir}/critic/released-rounds.json`, { schema: "pipeline.critic-released-rounds.v1", featureId, rounds: releasedRounds });
    }
  } catch { /* non-fatal: never block close */ }
  return null;
}

// C67-TD T11 (PO tile: a warning, no new gate): a stage-0 commit of the feature (trailer `Dispatch: stage-0 (elephant)`) that touches product paths but adds or changes no test file.
// The close's own commits and evidence-only commits are not asked for a test. Null when nothing is listed or the range cannot be read.
const TEST_PATH = /(?:^|\/)(?:tests?|__tests__)\/|[._-](?:test|spec)\.[A-Za-z]+$|(?:^|\/)test_[^/]*$/u;
const GOVERNANCE_OR_DOC_PATH = /^(?:docs|specs|backlog|architecture|project|audit-bundles|\.claude|\.codex|\.agents)\/|(?:^|\/)(?:README|AGENTS|CLAUDE|GEMINI|SETUP|CHANGELOG)\.md$|(?:^|\/)\.(?:gitignore|gitattributes|gitleaksignore)$/u;
export function stageZeroCommitsWithoutTest({ root, featureId, runner, profile = null }) {
  try {
    const git = (args) => runner("git", ["-c", "core.quotepath=off", ...args]);
    const range = featureRangeBase({ rootDir: root, featureId, runGit: (args) => runner("git", args) });
    if (range.status !== "found") return null;
    const listing = git(["log", "--first-parent", "--no-renames", "--name-only", "--format=%x00%H%x09%s", "--grep=^Dispatch: stage-0 (elephant)$", range.base === null ? "HEAD" : `${range.base}..HEAD`]);
    if (listing?.status !== 0) return null;
    const commits = [];
    let hasStage0WithTest = false;
    for (const chunk of String(listing.stdout ?? "").split("\0")) {
      if (chunk.trim() === "") continue;
      const [header, ...rest] = chunk.split(/\r?\n/u);
      const [rawCommit, ...subjectParts] = header.split("\t");
      const commit = (rawCommit ?? "").trim();
      const subject = subjectParts.join("\t");
      if (!/^[a-f0-9]{40,64}$/u.test(commit) || subject.startsWith("chore(close):")) continue;
      const paths = rest.map((path) => path.trim()).filter((path) => path !== "");
      if (paths.some((path) => TEST_PATH.test(path))) { hasStage0WithTest = true; continue; }
      if (paths.every((path) => isEvidencePath(path, featureId) || GOVERNANCE_OR_DOC_PATH.test(path))) continue;
      commits.push({ commit: commit.slice(0, 12), subject: subject.slice(0, 120) });
    }
    if (commits.length === 0 || (profile === "mini" && hasStage0WithTest)) return null;
    return { status: "listed", commits, notice: `Warning: ${commits.length} stage-0 commit(s) of this feature change product files but add or change no test file: ${commits.slice(0, 8).map((entry) => `${entry.commit} ${entry.subject}`).join("; ")}${commits.length > 8 ? "; ..." : ""}. Nothing is refused; a stage-0 fix is meant to carry its test.` };
  } catch { return null; }
}

// C68 D13 (T20, a warning, no gate): a dispatch of the feature whose record note (the host finalizer's `testFirstBriefed: yes.`) says it was briefed test-first, and whose same note does not
// say `testFirstEvidence: attested`. The feature scope is the dispatch projection's own (a briefing naming another feature's item is left out). Null when none is listed or the source cannot be read.
export function testFirstBriefedWithoutEvidence({ root, featureId, readInputs }) {
  try {
    const { records = [], briefings = new Map() } = (readInputs ?? readCloseDispatchInputs)(root);
    const dispatches = [];
    const presentUnattested = [];
    const missing = [];
    for (const { record } of records) {
      if ((briefings.get(record.taskId) ?? []).some((hit) => typeof hit.itemId === "string" && !hit.itemId.startsWith(`${featureId}.`))) continue;
      const notes = (Array.isArray(record.log) ? record.log : []).map((entry) => (typeof entry?.note === "string" ? entry.note : ""));
      if (notes.some((note) => /\btestFirstBriefed: yes\b/u.test(note)) && !notes.some((note) => /\btestFirstEvidence: attested\b/u.test(note))) {
        dispatches.push(record.taskId);
        if (typeof root === "string" && existsSync(join(root, "evidence", `${record.taskId}-red-evidence.txt`))) presentUnattested.push(record.taskId);
        else missing.push(record.taskId);
      }
    }
    if (dispatches.length === 0) return null;
    dispatches.sort();
    presentUnattested.sort();
    missing.sort();
    const breakdown = presentUnattested.length > 0 ? ` (${presentUnattested.length} present on disk under evidence/*-red-evidence.txt but unattested; ${missing.length} missing)` : "";
    return { status: "listed", dispatches, presentUnattested, missing, notice: `Warning: ${dispatches.length} dispatch(es) of this feature were briefed test-first and carry no attested RED evidence: ${dispatches.slice(0, 8).join("; ")}${dispatches.length > 8 ? "; ..." : ""}${breakdown}. Nothing is refused; the Critic rubric names the point.` };
  } catch { return null; }
}

// PO Decision E2-A: report-only quality gap when a feature's committed product range touches web/UI files outside architecture/backlog/docs/specs/evidence/scratch/tests and no feature-bound browser-verifier report exists.
const WEB_UI_FILE = /\.(?:html|htm|tsx|jsx|vue|svelte|css|scss|less)$/iu;
const WEB_UI_EXCLUDED = /^(?:architecture|backlog|docs|specs|evidence|scratch|tests|__tests__)\/|(?:^|\/)(?:tests|__tests__)\//iu;
function executedBrowserReports(dir, prefix, out = []) {
  try {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const rel = prefix === "" ? entry.name : `${prefix}/${entry.name}`;
      if (entry.isDirectory()) executedBrowserReports(join(dir, entry.name), rel, out);
      else if (entry.isFile() && BROWSER_REPORT_RE.test(entry.name) && isExecutedBrowserReport(join(dir, entry.name))) out.push(rel);
    }
  } catch { /* directory missing or unreadable */ }
  return out;
}
export function resolveCloseHumanLanguage(root, state) {
  const fromState = state?.continuity?.runtime?.humanFacingLanguage;
  if (typeof fromState === "string" && fromState.trim() !== "") return fromState.trim();
  if (typeof root === "string" && root !== "") {
    for (const rel of ["pipeline.user.yaml", ".claude/pipeline.yaml", "project/pipeline.yaml"]) {
      try {
        const lang = parseYaml(readFileSync(resolve(root, rel), "utf8"))?.language?.human_facing;
        if (typeof lang === "string" && lang.trim() !== "") return lang.trim();
      } catch { /* try next */ }
    }
  }
  return "en";
}
export function browserVerifierUnobservedForFeature({ root, featureId, runner, heldOutputs = [] }) {
  try {
    if (typeof runner !== "function") return false;
    const git = (args) => runner("git", ["-c", "core.quotepath=off", ...args]);
    const range = featureRangeBase({ rootDir: root, featureId, runGit: (args) => runner("git", args) });
    if (range.status !== "found") return false;
    const listing = git(["log", "--first-parent", "-m", "--no-renames", "--name-only", "--format=%x00%H", range.base === null ? "HEAD" : `${range.base}..HEAD`]);
    if (listing?.status !== 0) return false;
    const rawListing = String(listing.stdout ?? "");
    const commits = rawListing.includes("\0") ? parseCommitPaths(rawListing) : [{ commit: null, paths: rawListing.split(/\r?\n/u).map((line) => line.trim()).filter(Boolean) }];
    const paths = commits.flatMap((entry) => entry.paths);
    const touchesUi = paths.some((path) => WEB_UI_FILE.test(path) && !WEB_UI_EXCLUDED.test(path));
    if (!touchesUi) return false;
    const featureEvPrefix = `specs/${featureId}/evidence/`;
    if (Array.isArray(heldOutputs) && heldOutputs.some((e) => typeof e?.path === "string" && e.path.startsWith(featureEvPrefix) && BROWSER_REPORT_RE.test(basename(e.path)) && isExecutedBrowserReportBytes(e.bytes, e.path))) return false;
    if (executedBrowserReports(resolve(root, `specs/${featureId}/evidence`), `specs/${featureId}/evidence`).length > 0) return false;
    const rootReports = executedBrowserReports(resolve(root, "evidence"), "evidence");
    if (rootReports.length === 0) return true;
    const pathSet = new Set(paths);
    const dirtySet = new Set(dirtyEntriesRead(runner).filter((entry) => entry.kind !== "deleted").map((entry) => entry.path));
    const commitOids = commits.map((entry) => entry.commit).filter(Boolean);
    const idPattern = typeof featureId === "string" && featureId !== "" ? new RegExp(`(?<![A-Za-z0-9-])${featureId.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&")}(?![A-Za-z0-9-])`, "u") : null;
    const bound = rootReports.some((rel) => {
      if (pathSet.has(rel) || dirtySet.has(rel)) return true;
      try {
        const text = readFileSync(resolve(root, rel), "utf8").slice(0, 65536);
        return (idPattern !== null && idPattern.test(text)) || commitOids.some((oid) => text.includes(oid) || text.includes(oid.slice(0, 12)));
      } catch { return false; }
    });
    return !bound;
  } catch { return false; }
}

// C73 S5a (Claude greenfield 2026-11-30): the three report-only gaps above and the README skeleton as ONE value for the acceptance stop and the closed-local summary (`acceptanceQualityGaps`: items and the `signing accepts:` line, or
// null). Report-only by decision (C32, C67-TD T11, C68 D13: a hint, never a gate): this only makes them visible where the human decides; nothing here refuses, and an unreadable source is no gap.
export function qualityGapsOf({ root, stageZero, testFirst, browserVerifierUnobserved = false }) {
  let readmeSkeleton = false;
  try { readmeSkeleton = readmeSkeletonOpen({ exists: (path) => existsSync(resolve(root, path)), readBytes: (path) => readFileSync(resolve(root, path)) }); } catch { readmeSkeleton = false; }
  return acceptanceQualityGaps({ missingRed: testFirst?.dispatches ?? [], stageZeroWithoutTest: (stageZero?.commits ?? []).map((entry) => entry.commit), readmeSkeleton, browserVerifierUnobserved });
}
// C73 S5c (AGY greenfield 2026-11-30, 070_15): a stop BEFORE the acceptance (triage receipts pending or overflowing) named no way back to `implementing` for an agent that decides to fix code; the PO had to sign an override for the Pipeline's own
// uncommitted close write. The decline is no route (it records the HUMAN's literal answer, and nobody was asked). The route is the package transition the planner admits while no acceptance is recorded or signed (lib/feature-package-topology.mjs).
export function fixCodeInsteadLine({ stateWriter, root, manifest }) {
  const flags = `--root ${root} --manifest ${manifest} --next-state implementing`;
  return `to fix code instead: node ${stateWriter} feature-package-plan ${flags}, then node ${stateWriter} feature-package-apply ${flags} --plan-sha256 <the planSha256 the plan printed> (admitted while no acceptance is recorded or signed; a plan with status noop means the package already says implementing, skip the apply; the stop itself restored the tracked package record, and the untracked Verify and scan evidence stay as they are: do not commit them or check them out, the rerun discards and rewrites them); then commit the fix, run a Critic delta round on the new candidate and rerun the identical command with the new packet`;
}
export const closeQualityGaps = ({ root, featureId, runner, profile = null }) => qualityGapsOf({ root, stageZero: stageZeroCommitsWithoutTest({ root, featureId, runner, profile }), testFirst: testFirstBriefedWithoutEvidence({ root, featureId }), browserVerifierUnobserved: browserVerifierUnobservedForFeature({ root, featureId, runner }) });

// C28 (AC-108, WSL run): the tracked, redacted projection of the feature's dispatches (briefing texts with digests, dispatch records) goes into the feature's evidence directory, so it travels in the
// one close commit and the bundle carries it. Nothing to project, or a source that cannot be read, writes nothing and never stops the close. Returns the written path or null.
export function writeDispatchProjection({ root, evidenceDir, featureId, readInputs }) {
  try {
    const projection = projectCloseDispatches({ featureId, ...(readInputs ?? readCloseDispatchInputs)(root) });
    if (projection.dispatches.length > 0 || projection.gaps.length > 0) {
      const target = `${evidenceDir}/dispatch-projection.json`;
      mkdirSync(dirname(resolve(root, target)), { recursive: true }); writeFileSync(resolve(root, target), closeDispatchProjectionBytes(projection));
      return target;
    }
  } catch { /* nothing is projected */ }
  return null;
}

// ADR-0096 (Decision 6): the proven list of gate-definition changes, read again at the candidate the bundle names, travels in the one close commit.
// A list that cannot be read here is left out; the close's own check still refuses an unproven or unreadable range. Returns the written path or null.
export function writeGateChangesRecord({ root, evidenceDir, listGateChanges }) {
  try {
    const listed = listGateChanges();
    if (listed?.status === "proven" && listed.record?.schema === "pipeline.gate-definition-changes.v1") {
      const target = `${evidenceDir}/gate-changes.json`;
      mkdirSync(dirname(resolve(root, target)), { recursive: true }); writeFileSync(resolve(root, target), `${JSON.stringify(listed.record, null, 2)}\n`);
      return target;
    }
  } catch { /* left out */ }
  return null;
}

// PO Decision 1A: require either a browser-verifier report or an explicit browser/device --open-check before offering acceptance for a web/UI feature.
const BROWSER_OPEN_CHECK = /\b(?:browser|chrome|firefox|safari|webkit|playwright|chromium|android|ios|tablet|mobile|device|ger[aä]te?|headless)\b/iu;
function browserVerifyGapStopMessage({ featureId, rerunCommand }) {
  return {
    code: "ONESHOT-BROWSER-VERIFY-UNACCOUNTED",
    reason: `This feature changed web/UI product files, no feature-scoped browser-verifier report exists under specs/${featureId}/evidence/, and no explicit browser/device open check was declared.`,
    repair: `Either (1) dispatch pipeline-core:browser-verifier from templates/prompts/browser-verifier.md (passing the explicit configured duty.read model parameter, Report path: specs/${featureId}/evidence/browser-verifier-report.md, Write scope: specs/${featureId}/evidence/browser-verifier-report.md, and concrete Plugin root) — or if Playwright is absent and system Chrome/Chromium/Edge is available, run browser-evidence-preflight.mjs --root . --smoke-dir <dir> --entry <file> --system-browser-smoke specs/${featureId}/evidence/browser-smoke-report.md and commit it — then rerun: ${rerunCommand}; OR (2) if no browser is available on this host, explicitly disclose the gap to the PO by rerunning: ${rerunCommand} --open-check "Browser verification not run automatically (<reason>); manual browser check required".`,
  };
}
export function browserVerifyGapStop({ root, featureId, runner, openChecks, browserOpen, rerunCommand, heldOutputs = [] }) {
  if (!browserVerifierUnobservedForFeature({ root, featureId, runner, heldOutputs })) return null;
  if ((browserOpen?.browserProduct === true && browserOpen?.browserCapabilityState !== "ready") || (Array.isArray(openChecks) && openChecks.some((c) => BROWSER_OPEN_CHECK.test(String(c))))) return null;
  return browserVerifyGapStopMessage({ featureId, rerunCommand });
}
export function earlyOpenChecksAndBrowserStop({ root, featureId, runner, openChecks, browserOpenFn, rerunText, alreadyHasAcceptance }) {
  const openCheckValidation = validateOneShotOpenChecks(openChecks);
  if (!openCheckValidation.ok) return { stage: "acceptance", code: openCheckValidation.code, reason: openCheckValidation.reason, repair: `${openCheckValidation.repair} ${rerunText}` };
  if (alreadyHasAcceptance) return null;
  if (Array.isArray(openChecks) && openChecks.some((c) => BROWSER_OPEN_CHECK.test(String(c)))) return null;
  if (!browserVerifierUnobservedForFeature({ root, featureId, runner })) return null;
  const browserOpen = typeof browserOpenFn === "function" ? browserOpenFn() : undefined;
  if (browserOpen?.browserProduct === true && browserOpen?.browserCapabilityState !== "ready") return null;
  return { stage: "acceptance", ...browserVerifyGapStopMessage({ featureId, rerunCommand: rerunText }) };
}

const cleanCell = (value, fallback) => { const s = String(value ?? "").replace(/[\r\n\t|]+/gu, " ").replace(/\s+/gu, " ").trim(); return s === "" ? fallback : s; };
/** Append one idempotent ledger row to telemetry/costs.md when the file exists and does not yet list this featureId. */
function priorCloseTelemetrySums(content) {
  let tokenRows = 0, sumIn = 0, sumOut = 0, sumCw = 0, sumCr = 0, cwRows = 0, crRows = 0, sessionRows = 0, sumSessions = 0;
  for (const line of String(content ?? "").split(/\r?\n/u)) {
    if (!line.startsWith("|") || !line.includes("auto-recorded at local close") || line.includes("cumulative;")) continue;
    const cell = (line.split("|")[6] ?? "").trim();
    const tm = /^in\s+(\d+)\s*\/\s*out\s+(\d+)\s*\/\s*cache-write\s+(\d+|n\/a)\s*\/\s*cache-read\s+(\d+|n\/a)$/u.exec(cell);
    if (tm) {
      tokenRows += 1; sumIn += Number(tm[1]); sumOut += Number(tm[2]);
      if (tm[3] !== "n/a") { cwRows += 1; sumCw += Number(tm[3]); }
      if (tm[4] !== "n/a") { crRows += 1; sumCr += Number(tm[4]); }
      continue;
    }
    const sm = /^(\d+)\s+session\(s\)$/u.exec(cell);
    if (sm) { sessionRows += 1; sumSessions += Number(sm[1]); }
  }
  return { tokenRows, sumIn, sumOut, sumCw, sumCr, cwRows, crRows, sessionRows, sumSessions };
}

export function appendCloseTelemetryRow({ root, featureId, profile = null, criticStatus = null, telemetryRun = null, date = new Date().toISOString().slice(0, 10) } = {}) {
  try {
    if (typeof root !== "string" || root === "" || typeof featureId !== "string" || featureId === "") return false;
    const target = resolve(root, "telemetry/costs.md");
    if (!existsSync(target)) return false;
    const content = readFileSync(target, "utf8");
    const safeFeature = cleanCell(featureId, "");
    if (safeFeature === "" || content.includes(`| ${safeFeature} |`)) return false;
    const prior = priorCloseTelemetrySums(content);
    const t = telemetryRun?.tokens;
    let tokenSummary = "-";
    let note = "auto-recorded at local close";
    if (t !== null && t !== undefined && typeof t === "object") {
      const inOk = typeof t.input === "number" && Number.isFinite(t.input);
      const outOk = typeof t.output === "number" && Number.isFinite(t.output);
      const cwOk = typeof t.cacheWrite === "number" && Number.isFinite(t.cacheWrite);
      const crOk = typeof t.cacheRead === "number" && Number.isFinite(t.cacheRead);
      if (prior.tokenRows > 0 && inOk && outOk) {
        const cwDelta = !cwOk || (prior.cwRows === 0 ? true : t.cacheWrite >= prior.sumCw);
        const crDelta = !crOk || (prior.crRows === 0 ? true : t.cacheRead >= prior.sumCr);
        if (t.input >= prior.sumIn && t.output >= prior.sumOut && cwDelta && crDelta) {
          const cwVal = cwOk ? (prior.cwRows > 0 ? t.cacheWrite - prior.sumCw : t.cacheWrite) : "n/a";
          const crVal = crOk ? (prior.crRows > 0 ? t.cacheRead - prior.sumCr : t.cacheRead) : "n/a";
          tokenSummary = `in ${t.input - prior.sumIn} / out ${t.output - prior.sumOut} / cache-write ${cwVal} / cache-read ${crVal}`;
          note = "delta since prior close; auto-recorded at local close";
        } else {
          tokenSummary = `in ${t.input} / out ${t.output} / cache-write ${cwOk ? t.cacheWrite : "n/a"} / cache-read ${crOk ? t.cacheRead : "n/a"}`;
          note = "cumulative; auto-recorded at local close";
        }
      } else {
        tokenSummary = `in ${inOk ? t.input : "n/a"} / out ${outOk ? t.output : "n/a"} / cache-write ${cwOk ? t.cacheWrite : "n/a"} / cache-read ${crOk ? t.cacheRead : "n/a"}`;
      }
    } else if (typeof telemetryRun?.sessions === "number") {
      if (prior.sessionRows > 0) {
        if (telemetryRun.sessions >= prior.sumSessions) { tokenSummary = `${telemetryRun.sessions - prior.sumSessions} session(s)`; note = "delta since prior close; auto-recorded at local close"; }
        else { tokenSummary = `${telemetryRun.sessions} session(s)`; note = "cumulative; auto-recorded at local close"; }
      } else {
        tokenSummary = `${telemetryRun.sessions} session(s)`;
      }
    }
    const row = `| ${cleanCell(date, "-")} | ${safeFeature} | ${cleanCell(profile, "feature")} | - | close (${cleanCell(criticStatus, "reviewed")}) | ${cleanCell(tokenSummary, "-")} | - | - | ${note} |\n`;
    appendFileSync(target, `${content !== "" && !content.endsWith("\n") ? "\n" : ""}${row}`, "utf8");
    return true;
  } catch { return false; }
}

const README_ADVISORY_EXCLUDED = /^(?:docs|specs|architecture|backlog|evidence|tests|__tests__|e2e|\.claude|project)\//iu;
/** Non-blocking advisory when product files changed in the feature range without updating README.md. */
export function readmeFreshnessAdvisory({ root, featureId, runner } = {}) {
  try {
    if (typeof runner !== "function" || typeof featureId !== "string" || featureId === "") return null;
    const git = (args) => runner("git", ["-c", "core.quotepath=off", ...args]);
    const range = featureRangeBase({ rootDir: root, featureId, runGit: (args) => runner("git", args) });
    if (range.status !== "found") return null;
    const listing = git(["log", "--first-parent", "-m", "--no-renames", "--name-only", "--format=", range.base === null ? "HEAD" : `${range.base}..HEAD`]);
    if (listing?.status !== 0) return null;
    const paths = String(listing.stdout ?? "").split("\n").map((path) => path.trim()).filter((path) => path !== "");
    if (paths.length === 0 || paths.includes("README.md")) return null;
    const touchesProduct = paths.some((path) => !README_ADVISORY_EXCLUDED.test(path) && !TEST_PATH.test(path));
    if (!touchesProduct) return null;
    return "Advisory: this feature modified product files without updating README.md; verify README.md still reflects current usage and commands (non-blocking).";
  } catch { return null; }
}

/** Auto-archive strictly unbound zero-authority non-own orphan descriptors before cleanup-complete; fail-open on any error. */
export function archiveUnboundZeroAuthorityOrphans({ root, actor, commonDir = null, env = process.env } = {}) {
  try {
    const own = resolveOwnSessionDescriptor({ runner: invokingRunnerFromEnv(env), env, commonDir });
    let ownSessionId = own.descriptorSessionId;
    const plan = planOrphanDescriptorArchive({ rootDir: root, requesterSessionId: ownSessionId });
    if (ownSessionId === null && own.runner === "antigravity") {
      const agy = [...(plan.candidates ?? []), ...(plan.refusals ?? [])].filter((d) => typeof d?.sessionId === "string" && d.sessionId.startsWith("antigravity-"));
      if (agy.length === 1 && agy[0].ownerStatus === "unavailable") ownSessionId = agy[0].sessionId;
    }
    let archived = 0;
    for (const candidate of plan.candidates ?? []) {
      if (candidate?.bindingState !== "unbound" || candidate.sessionId === ownSessionId) continue;
      try {
        const res = applyOrphanDescriptorArchive({
          rootDir: root,
          sessionId: candidate.sessionId,
          expectedDescriptorSha256: candidate.descriptorSha256,
          by: actor,
          reason: "auto-archived unbound zero-authority prior-session orphan before close cleanup",
          requesterSessionId: ownSessionId,
        });
        if (res?.status === "archived" || res?.mutated === true) archived += 1;
      } catch { /* fail-open per candidate */ }
    }
    return { archived };
  } catch {
    return { archived: 0 };
  }
}

const PUSH_REMOTE_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/u;
const PUSH_DEST_RE = /^refs\/heads\/[A-Za-z0-9._/-]{1,200}$/u;
export function normalizePushDestination(value) {
  if (typeof value !== "string" || value === "" || /[\u0000-\u001f\u007f\s\\]/u.test(value)) return null;
  if (value.startsWith("refs/") && !value.startsWith("refs/heads/")) return null;
  const normalized = value.startsWith("refs/heads/") ? value : `refs/heads/${value}`;
  if (!PUSH_DEST_RE.test(normalized) || normalized.includes("..") || normalized.includes("//") || normalized.endsWith("/") || normalized.endsWith(".")) return null;
  const branch = normalized.slice("refs/heads/".length);
  if (branch.startsWith("-") || branch.startsWith(".") || branch.endsWith(".lock")) return null;
  const segments = branch.split("/");
  if (segments.some((seg) => seg === "" || seg === "." || seg === ".." || seg.startsWith(".") || seg.startsWith("-") || seg.endsWith(".lock"))) return null;
  return normalized;
}
export function validatePushRemote(value) {
  if (typeof value !== "string" || !PUSH_REMOTE_RE.test(value)) return null;
  if (value.includes("..") || value.endsWith(".lock") || /[\u0000-\u001f\u007f\s/\\]/u.test(value)) return null;
  return value;
}

function sanitizeAutoCommitDetail(text, root) {
  let out = String(text ?? "").replace(/[\r\n]+/gu, " ").replace(/\s+/gu, " ").trim();
  for (const base of [root, typeof root === "string" && root !== "" ? resolve(root) : "", tmpdir()]) {
    if (typeof base === "string" && base.length > 1) out = out.split(base).join("<path>").split(base.replace(/\\/gu, "/")).join("<path>");
  }
  return out.replace(/[A-Za-z]:[\\/][^\s'")]+/gu, "<path>").replace(/(?:^|(?<=[\s'"(=:]))\/[^\s'"),:;]+/gu, "<path>").slice(0, 240);
}
const AUTO_COMMIT_ADD_BATCH_SIZE = 40;
/** GF16-3 (ADR-0128 Decision 5) + C102-W4: chunks git add in batches of 40 paths, commits with -F without repeating paths, and returns typed diagnostics. */
export function autoCommitCloseOutputsDetailed({ runner, root, paths, message, forceAdd = false, stages = null, stageName = "critic-addenda-auto-committed" }) {
  if (!Array.isArray(paths) || paths.length === 0) return { ok: false, reasonCode: "empty-paths", detail: "no paths supplied for auto-commit" };
  for (const path of paths) {
    if (typeof path !== "string" || path === "" || isAbsolute(path) || path.includes("\\") || path.split(/[\\/]/u).includes("..")) {
      return { ok: false, reasonCode: "path-unclean", detail: sanitizeAutoCommitDetail(`invalid path in auto-commit list: ${String(path)}`, root) };
    }
    if (!existsSync(resolve(root, path)) && runner("git", ["ls-files", "--error-unmatch", "--", path])?.status !== 0) {
      return { ok: false, reasonCode: "path-unclean", detail: sanitizeAutoCommitDetail(`path missing on disk and untracked: ${path}`, root) };
    }
  }
  const staged = runner("git", ["diff", "--cached", "--name-only"]);
  if (staged?.status !== 0) return { ok: false, reasonCode: "staged-changes-present", detail: sanitizeAutoCommitDetail(staged?.stderr || staged?.stdout || "unable to inspect staged index", root) };
  const stagedNames = String(staged.stdout ?? "").split(/\r?\n/u).map((line) => line.trim()).filter(Boolean);
  if (stagedNames.length > 0) {
    return { ok: false, reasonCode: "staged-changes-present", detail: sanitizeAutoCommitDetail(`unrelated staged changes present: ${stagedNames.slice(0, 5).join(", ")}${stagedNames.length > 5 ? ", ..." : ""}`, root) };
  }
  for (let i = 0; i < paths.length; i += AUTO_COMMIT_ADD_BATCH_SIZE) {
    const batch = paths.slice(i, i + AUTO_COMMIT_ADD_BATCH_SIZE);
    const added = runner("git", ["add", ...(forceAdd ? ["-f"] : []), "--", ...batch]);
    if (added?.status !== 0) {
      if (i > 0) runner("git", ["reset", "-q"]);
      return { ok: false, reasonCode: "git-add-failed", detail: sanitizeAutoCommitDetail(added?.stderr || added?.stdout || "git add failed", root) };
    }
  }
  const msgDir = mkdtempSync(join(tmpdir(), "close-auto-msg-"));
  const msgPath = join(msgDir, "commit-msg.txt");
  writeFileSync(msgPath, `${String(message ?? "chore(evidence): bind close outputs").trim()}\n`);
  try {
    const committed = runner("git", ["commit", "-q", "-F", msgPath]);
    if (committed?.status !== 0) {
      runner("git", ["reset", "-q"]);
      return { ok: false, reasonCode: "git-commit-failed", detail: sanitizeAutoCommitDetail(committed?.stderr || committed?.stdout || "git commit failed", root) };
    }
    if (Array.isArray(stages)) stages.push(stageName);
    return { ok: true };
  } finally {
    rmSync(msgDir, { recursive: true, force: true });
  }
}
export function autoCommitCloseOutputs(options) {
  return autoCommitCloseOutputsDetailed(options).ok;
}

/** Fail-open read-only check whether the remote destination already holds a different commit requiring confirmation or a new branch. */
export function observePushTargetOccupiedAdvisory({ root, remote, destination, candidateHead, destinationSource = null, remoteCommitFn = undefined, runGit = null } = {}) {
  try {
    if (remoteCommitFn === null) return null;
    if (typeof root !== "string" || root === "" || typeof remote !== "string" || remote === "" || typeof destination !== "string" || destination === "" || typeof candidateHead !== "string" || !/^[0-9a-f]{40,64}$/iu.test(candidateHead)) return null;
    const resolveRemote = typeof remoteCommitFn === "function" ? remoteCommitFn : remoteCommit;
    const remoteHead = resolveRemote(root, remote, destination);
    if (typeof remoteHead !== "string" || !/^[0-9a-f]{40,64}$/iu.test(remoteHead) || remoteHead.toLowerCase() === candidateHead.toLowerCase()) return null;
    const git = typeof runGit === "function"
      ? runGit
      : (args) => spawnSyncClosed("git", ["-C", root, ...args], { encoding: "utf8", shell: false, timeout: 5000 });
    const isAncestor = git(["merge-base", "--is-ancestor", remoteHead, candidateHead])?.status === 0;
    if (isAncestor && destinationSource !== "fallback") return null;
    const reason = !isAncestor
      ? `remote ${remote} ${destination} already holds ${remoteHead.slice(0, 12)}, which is not an ancestor of candidate ${candidateHead.slice(0, 12)}`
      : `remote ${remote} ${destination} (fallback destination, clean fast-forward over ${remoteHead.slice(0, 12)}) already exists`;
    const notice = !isAncestor
      ? `Warning: ${reason}. Confirm with the PO or rerun with --push-destination refs/heads/<new-branch> before signing.`
      : `Info (fast-forward on fallback destination): ${reason}. Proceed to sign if this is your intended feature branch, or rerun with --push-destination refs/heads/<new-branch> to push to a separate branch.`;
    return {
      code: "PUSH-TARGET-OCCUPIED",
      remote,
      destination,
      remoteCommit: remoteHead,
      candidateHead,
      destinationSource: destinationSource ?? null,
      isAncestor,
      notice,
    };
  } catch { return null; }
}

export function acceptanceRequestFailureStop({ headTree, askedChecks, startedNote, rerunText } = {}) {
  if (headTree === null) {
    return {
      code: "ONESHOT-HEAD-UNREADABLE",
      reason: "The candidate tree (HEAD^{tree}) could not be read, so the signature request cannot be bound to it.",
      repair: `diagnose the repository read-only with \`git rev-parse --verify HEAD^{tree}\` and \`git fsck --no-dangling\`, repair what they name, then rerun the identical command: ${rerunText}`,
    };
  }
  const causes = [];
  if (startedNote !== null && startedNote !== undefined && !isValidAcceptanceNote(startedNote)) {
    causes.push("invalid --started-note (must be 1..500 single-line characters without control characters or host paths)");
  }
  if (!Array.isArray(askedChecks) || askedChecks.length < 1 || askedChecks.length > 9) {
    causes.push(`--open-check count out of bounds (expected 1..9 checks, got ${Array.isArray(askedChecks) ? askedChecks.length : 0})`);
  } else if (askedChecks.some((c) => typeof c !== "string" || c === "" || c.length > 200 || c !== c.replace(/\s+/gu, " ").trim())) {
    causes.push("an --open-check entry is empty, exceeds 200 characters, or contains unnormalized whitespace or control characters");
  }
  const detail = causes.length > 0 ? causes.join("; ") : "one or more acceptance request fields (--started-note, --open-check, or candidate metadata) failed validation";
  return {
    code: "ONESHOT-ACCEPTANCE-REQUEST-INVALID",
    reason: `The signature acceptance request could not be constructed for this candidate: ${detail}.`,
    repair: `fix the invalid --started-note (<=500 chars, single-line, no control chars or host paths) or --open-check (1..9 checks, <=200 chars each), then rerun the identical command: ${rerunText}`,
  };
}
