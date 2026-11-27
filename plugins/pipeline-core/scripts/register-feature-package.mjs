#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0
//
// register-feature-package.mjs --root <root> [--add-review-unit | --add-diagnostic-evidence <path>] [--stage]
//
// `--stage` (last argument) stages exactly the `commitPaths` of the result; it never commits. `--commit` (last argument, implies --stage) also commits
// exactly those paths with the commit-pipeline-owned trailers (C66-TI).
//
// `--add-diagnostic-evidence <path>` (D165-CDR) registers a Critic diagnostic (a file under
// `specs/<feature>/evidence/`, produced by critic-diagnostic-evidence.mjs) and the log it names as
// immutable candidate-evidence entries of the feature manifest, after validating it against its own
// recorded candidate; it prints the paths to commit.
//
// `--add-spec-addendum <record>` (ADR-0095) registers a PO-approved Spec addendum (immutable `design`)
// and its approval record (candidate-evidence) once the private approval of kind spec-addendum exists.
//
// `--add-review-unit` (PF-34) adds the Critic review unit and its manifest entry to a feature
// registered before the unit existed; it prints the two paths to commit and the review base.
//
// Registers the accepted delivery contract envelope of an approved plan (plan approval v9)
// in `specs/<feature>/lifecycle.json`, the manifest that `readAcceptedDeliveryContract`
// resolves it through. Without this registration the first item-governed dispatch of a
// consumer project is refused `CAC-REGISTRATION-INVALID`.
//
// Reads the active feature, the plan submission and the approval's `acceptedContract.path`
// from the project authority State through the existing resolvers. Writes the manifest
// (validated by `validateFeaturePackage`) and, only when the feature has none yet, a
// Pipeline-owned acceptance pointer and result record (exclusive create, listed in
// `commitPaths`); a file that already exists is registered as found and never rewritten.
// Never overwrites, never rewrites the envelope, never changes authority state, never
// commits. The result names the rigor level and its `rigorSource`. Prints one JSON result.
// Exit 0: registered | already-registered. Exit 2: refused (typed FPR-* code).
import { spawnSync } from "node:child_process";
import { existsSync, realpathSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { PUSH_THREAT_MODEL_FILE } from "../lib/close-chain-guide.mjs";
import { addCriticDeltaRequest, addCriticDiagnosticEvidence, addCriticReviewLineage, addCriticReviewUnit, addSpecAddendum, addVerifyEvidence, registerFeaturePackage, writeCriticDeltaSkeleton } from "../lib/feature-package-registration.mjs";
import { registrationCommitMessage, runningGoldfishScopeNotices } from "./commit-pipeline-owned.mjs";
import { readAcceptedDeliveryContract, readState } from "./pipeline-state.mjs";

function git(root, args, timeout = 10000) {
  return spawnSync("git", ["-C", root, ...args], { encoding: "utf8", shell: false, timeout });
}

/** Commit order the operator must follow; the binding carries the candidate, so it comes last. */
function commitPlan(root, result) {
  const forceEnvelope = git(root, ["check-ignore", "-q", "--", result.envelopePath]).status === 0;
  const trackedEnvelope = git(root, ["ls-files", "--error-unmatch", "--", result.envelopePath]).status === 0;
  // Files this run generated (a missing acceptance pointer, a missing result record) belong to the same commit.
  const generatedPaths = (result.generated ?? []).map((entry) => entry.path);
  const steps = [
    { step: 1, action: forceEnvelope && !trackedEnvelope ? "git add -f -- <envelopePath>" : "git add -- <envelopePath> (skip when already tracked)" },
    { step: 2, action: "git add -- <manifestPath>" + (generatedPaths.length > 0 ? " and every generated path in commitPaths" : "") },
    { step: 3, action: "commit all of commitPaths in one commit via git commit -F scratch/<msg>.txt with Conventional Commits subject and both trailers: AI-Assisted: true and Dispatch: stage-0 (elephant)" },
    { step: 4, action: "only then generate the item binding: dispatch-briefing.mjs binding --root <root> ... (a binding generated before this commit carries a stale candidate)" },
  ];
  return { commitPaths: [...new Set([result.manifestPath, result.envelopePath, ...generatedPaths])], envelopeTracked: trackedEnvelope, envelopeIgnored: forceEnvelope, order: steps, pushThreatModel: pushThreatModelReadback(root) };
}

/**
 * D4a readback: every non-checkpoint push demands `project/push-threat-model.md` (push-prepare's `push-threat-model` check). A model first created at
 * the Close changes the candidate after the Critic and Verify already ran and forces a second round for no product change, so the registration (the
 * draft commit, before the binding) says whether it exists and, when it does not, names the command and where its output belongs. Advice only: it
 * writes nothing and enforces nothing.
 */
export function pushThreatModelReadback(root) {
  const present = existsSync(resolve(root, PUSH_THREAT_MODEL_FILE));
  if (present) return { path: PUSH_THREAT_MODEL_FILE, present: true };
  return {
    path: PUSH_THREAT_MODEL_FILE,
    present: false,
    materializeCommand: "node <plugin-root>/scripts/pipeline-state.mjs materialize-push-threat-model",
    commitWith: "commitPaths, in the same draft commit, before the item binding is generated",
    why: "a push needs this file; created at the Close it moves the candidate after the Critic and Verify ran and forces a second round",
  };
}

export const REGISTER_FEATURE_PACKAGE_HELP = [
  "register-feature-package.mjs --root <root> [--supersedes <predecessor feature id> | --add-review-unit | --add-diagnostic-evidence <path> | --add-verify-evidence <path> | --add-review-lineage --packet <packetId> [--feature <feature id>] | --write-delta-skeleton <input.json> [--feature <feature id>] | --add-delta-request <input.json> [--confirm-full-round] [--feature <feature id>] | --add-spec-addendum <approval record>] [--stage]",
  "",
  "Several features with a Critic review unit (an active feature and a retained DISCARDED predecessor): the lineage verb picks the feature the consumed packet's course claim binds, and the delta verb leaves out the retained predecessors",
  "  (discarded in the State, or named by a successor's supersedes). Where that does not decide, name the feature with a trailing --feature <feature id> on the lineage or delta command; it is checked, never trusted.",
  "",
  "Successor of a DISCARDED feature (the feature it replaces was discarded; its implementation stays in Git history): register it with `register-feature-package.mjs --root <root> --supersedes <predecessor feature id>`.",
  "  The manifest then carries `supersedes: <id>` and the Critic course admission starts the first full review before the inherited implementation, with no --successor-of at review time. The State must record the predecessor",
  "  as discarded (discard it first with the discard-feature route, or register without the flag when the feature is an ordinary one). The flag is given at the first registration only: an approved manifest is never edited,",
  "  so a feature already registered without it names the predecessor at review time with --successor-of <feature id of the discarded predecessor>.",
  "",
  "Add --stage as the LAST argument to stage exactly the paths the result names in commitPaths (the result then carries staged: [...]). It never commits and stages nothing else:",
  "  your commit stays one `git commit -F scratch/<message>.txt` of what is staged, ending with both GIT-03 trailers (`AI-Assisted: true` and `Dispatch: stage-0 (elephant)`). Note: `commit-pipeline-owned.mjs` takes no file path arguments (passing a path under `specs/<feature>/evidence/` refuses CPO-ARGS).",
  "",
  "Add --commit as the LAST argument instead of --stage (it implies --stage) to also commit exactly those paths in the same call: one commit of commitPaths only, with the message and both GIT-03 trailers of commit-pipeline-owned.mjs (`AI-Assisted: true`, `Dispatch: stage-0 (elephant)`); the result carries commit: <id>.",
  "  It refuses FPR-COMMIT-STAGED-OTHER before any write when other paths are already staged (naming them), never uses a wildcard add, and makes no empty commit when nothing new was staged.",
  "",
  "Feature-close audit route, package side (run in this order, nothing committed in between: the package candidate must equal HEAD):",
  "  1. Produce passing Verify evidence for HEAD: verify-evidence-producer.mjs --root <root> --mode candidate --critic-packet-id <id> --out specs/<feature>/evidence/<name>.json",
  "  2. Register it: register-feature-package.mjs --root <root> --add-verify-evidence specs/<feature>/evidence/<name>.json",
  "  3. pipeline-state.mjs feature-package-plan, then feature-package-apply, with --next-state verifying (this binds the candidate to HEAD), then the same with --next-state completed.",
  "  4. Plan the close with close-coordinator.mjs plan-transition --phase feature-close-prepared --audit-request <path> --critic-verify-lifecycle <id>.",
  "",
  "Critic diagnostic evidence route (run in this order):",
  "  1. Produce the diagnostic with scripts/critic-diagnostic-evidence.mjs.",
  "  2. Register it WITHOUT committing first (registration reads the working tree): register-feature-package.mjs --root <root> --add-diagnostic-evidence <path>",
  "  3. Commit the artifact, its log and the manifest the registration names in ONE evidence-only commit (the only form the admission accepts).",
  "  4. Rerun critic-dispatch-preflight.mjs with --registration-commit <that commit>.",
  "  5. A delta request that moves a trust boundary or is impact-ambiguous is admitted as an effective FULL round of the same course (RE-DELTA-FALLBACK-FULL); the verb says so.",
  "  6. If the range contains the handover file or a retained Critic result, first run critic-correction-input-bindings.mjs derive --root <root> --base <base> --head <candidate> --out <file under scratch/> and pass that file as --correction-input-bindings <file> (admit and finalize: review.correctionInputBindings, same value). Optional: the preflight derives the same bindings itself when the flag is omitted (echoed with derived: true); a history-named file in the range is refused early with CDP-HISTORY-IN-RANGE.",
  "",
  "Critic course lineage route (PF-94; register round N BEFORE the next correction commit):",
  "  1. Finalize the course round (session-critic-finalizer) so the packet is consumed.",
  "  2. Register it: register-feature-package.mjs --root <root> --add-review-lineage --packet <packetId>",
  "  3. Commit the manifest and the critic-lineage file the registration names, in one evidence-only commit.",
  "",
  "Critic delta request route (PF-94) for round 2 and later (run in this order):",
  "  1. The lineage of the last round is registered and committed (route above).",
  "  2. Make the correction commit.",
  "  3. Produce the diagnostic for it, register it (--add-diagnostic-evidence, route above), then commit artifact, log and manifest in one evidence-only commit.",
  "  4. Write the input JSON (the required keys are the two confirmations; the other two are optional overrides):",
  "     coordinatorImpactConfirmed  REQUIRED: true when the Coordinator confirmed the impact",
  "     impactAmbiguous         REQUIRED: true when the impact cannot be told",
  "     pathInvariantMap        optional: object that maps a changed path to its list of invariant ids. A path this course already registered an invariant for is filled in by the verb; give ids only for the others (an empty list also means: take the registered ones).",
  "     changedBehaviorClaims   optional: derived by the verb from the invariant ids of the map (sorted, unique); a list you give wins and must be a non-empty array of strings.",
  "     Complete input example (copy, then replace the path and the id):",
  '     {"coordinatorImpactConfirmed":true,"impactAmbiguous":false,"pathInvariantMap":{"src/example.mjs":["inv-example"]}}',
  "     An id is a bare token of letters, digits, dot, underscore and hyphen (at most 128 characters); the later admission refuses anything else naming the field (RE-DELTA-BINDINGS-INVALID with the field and its expected form).",
  "     A changed behaviour path with no registered id and no id in the file is refused FPR-DELTA-INVARIANT-UNKNOWN: the refusal names the paths, the field and this command; a tool never invents an id.",
  "     trustBoundaryChanged is no longer part of the input: a diff round is never made a full round by it. An input that still carries it is accepted and the value is ignored.",
  "     COST: true in impactAmbiguous makes the next round a FULL round over the whole feature range (several times the files and reviewers of a diff round)",
  "     and the registered value cannot be taken back. impactAmbiguous is true only when the effect cannot be told after reading the paths.",
  "     A cautious true is the expensive choice. The verb refuses a true value (FPR-DELTA-FULL-ROUND-UNCONFIRMED, nothing written)",
  "     until you rerun it with --confirm-full-round.",
  "     pathInvariantMap needs an entry for every behaviour path (every changed path that is not pipeline evidence); registered evidence paths need no entry (the lineage file, a registered diagnostic or Verify evidence file, the manifest): the verb writes no key for them and the Critic still sees them as changed paths.",
  "     A key of pathInvariantMap that is not a changed path is refused (FPR-DELTA-MAP) with the changed paths printed.",
  "     If <input.json> does not exist yet, run `register-feature-package.mjs --root <root> --write-delta-skeleton <input.json>` first (writes the path skeleton and exits 0; running `--add-delta-request` on a missing file also writes the skeleton and refuses FPR-DELTA-INPUT-PATH); complete it and run step 5.",
  "  5. Run: register-feature-package.mjs --root <root> --add-delta-request <input.json> [--confirm-full-round, only when a true value is meant]",
  "  6. Commit the manifest and the request file the verb names in one evidence-only commit (`git commit -F scratch/<msg>.txt` with trailers `AI-Assisted: true` and `Dispatch: stage-0 (elephant)`, never the input file).",
  "  7. Rerun critic-dispatch-preflight.mjs with the arguments the verb prints.",
  "  8. If the range contains the handover file or a retained Critic result, first run critic-correction-input-bindings.mjs derive --root <root> --base <base> --head <candidate> --out <file under scratch/> and pass that file as --correction-input-bindings <file> (admit and finalize: review.correctionInputBindings, same value). Optional: the preflight derives the same bindings itself when the flag is omitted (echoed with derived: true); a history-named file in the range is refused early with CDP-HISTORY-IN-RANGE.",
  "",
  "Spec addendum route (ADR-0095; a Critic finding needs a Spec correction inside the approved criteria):",
  "  1. The round's lineage is registered and committed (route above). Then write specs/<feature>/spec-addendum-<NN>.md (header: Base Spec, Critic packet, Findings) and commit it alone.",
  "  2. The PO approves it: pipeline-state.mjs approve-spec-addendum --by <label the PO gives> --addendum <path> (signature mode prints the signing step first).",
  "  3. Register it: register-feature-package.mjs --root <root> --add-spec-addendum specs/<feature>/evidence/spec-addendum-approval-<sha256>.json",
  "  4. Commit the manifest and the record in one commit, then correct the code; the next Critic round is a delta round that covers the addendum.",
  "",
  "Late lineage: if correction commits already follow a consumed round, its lineage can no longer be registered (CCA-TRANSPORT-SOURCE-DRIFT).",
  "  Retire the old batch with session-critic-finalizer inspect-course-takeover and supersede-course-takeover, then rerun round 1 on the course path.",
  "",
].join("\n");

/**
 * `--stage` (C28c, PO decision 2026-11-11): stage exactly the paths this run names in `commitPaths`, nothing else. The tool still never commits:
 * the commit stays the caller's one `git commit -F <message file>`. An ignored envelope is staged with `-f`, as the plan above says; a path that
 * cannot be staged stops the staging and is named, with the paths staged so far.
 */
export function stageCommitPaths(root, result) {
  if (result === null || typeof result !== "object" || result.status === "refused" || !Array.isArray(result.commitPaths)) return result;
  const staged = [];
  for (const path of result.commitPaths) {
    const ignored = path === result.envelopePath && git(root, ["check-ignore", "-q", "--", path]).status === 0;
    const added = git(root, ["add", ...(ignored ? ["-f"] : []), "--", path]);
    if (added.status !== 0) return { ...result, staged, stageRefused: path };
    staged.push(path);
  }
  return { ...result, staged };
}

/** C66-TI: the paths already staged in the index, or null when Git cannot say (the caller then refuses: nothing is guessed). */
export function otherStagedPaths(root) {
  const staged = git(root, ["diff", "--cached", "--name-only", "-z"]);
  return staged.status === 0 && typeof staged.stdout === "string" ? staged.stdout.split("\0").filter(Boolean) : null;
}

/**
 * `--commit` (C66-TI T1): commit exactly the paths this run staged, with the commit-pipeline-owned message and trailers. The pathspec names every
 * path, so nothing else rides along; nothing staged (an already-registered package) makes no commit; a failure keeps the staged paths and says so.
 */
export function commitStagedPaths(root, result, notify = (text) => process.stderr.write(`${text}\n`)) {
  if (result === null || typeof result !== "object" || result.status === "refused" || !Array.isArray(result.staged) || result.stageRefused !== undefined) return result;
  if (git(root, ["diff", "--cached", "--quiet", "--", ...result.staged]).status === 0) return { ...result, commit: null, commitNote: "nothing newly staged: no commit made" };
  // C67-TI2 T1: the running-Goldfish scope notice commit-pipeline-owned.mjs makes (the same check), printed before the commit and never blocking it.
  const notices = runningGoldfishScopeNotices({ root, paths: result.staged });
  for (const notice of notices) notify(notice);
  if (notices.length) result = { ...result, runningGoldfish: notices };
  const commit = git(root, ["commit", "-m", registrationCommitMessage(), "--", ...result.staged], 60000);
  if (commit.status !== 0) return { ...result, status: "refused", code: "FPR-COMMIT-FAILED", reason: `git commit failed: ${String(commit.stderr ?? "").trim().slice(0, 300)}`, repair: "the registration paths stay staged; fix the cause Git names and commit exactly commitPaths with git commit -F scratch/<message>.txt" };
  const head = git(root, ["rev-parse", "HEAD"]);
  return { ...result, commit: head.status === 0 ? head.stdout.trim() : null };
}

export function runRegisterFeaturePackage(argv, out = (text) => process.stdout.write(text)) {
  if (argv.length === 1 && argv[0] === "--help") { out(REGISTER_FEATURE_PACKAGE_HELP); return 0; }
  // C66-TI: `--commit` (last argument, implies --stage) stages and then commits exactly the registration paths.
  const commit = argv.length > 2 && argv.at(-1) === "--commit";
  const stage = commit || (argv.length > 2 && argv.at(-1) === "--stage");
  if (stage) argv = argv.slice(0, -1);
  // C30J-J13: an optional trailing `--feature <feature id>` names the feature course for the lineage and delta verbs only (it combines with nothing else).
  let featureSelector = null;
  if (argv.length > 4 && argv.at(-2) === "--feature") { featureSelector = argv.at(-1); argv = argv.slice(0, -2); }
  let stagingRoot = null;
  // `--commit` that could not stage or commit exits 2 although the registration itself succeeded: the caller must not read a missing commit as done.
  let commitFailed = false;
  const emit = (value) => {
    const staged = stage && stagingRoot !== null ? stageCommitPaths(stagingRoot, value) : value;
    const finished = commit && stagingRoot !== null ? commitStagedPaths(stagingRoot, staged) : staged;
    if (commit && (finished?.code === "FPR-COMMIT-FAILED" || finished?.stageRefused !== undefined)) commitFailed = true;
    return `${JSON.stringify(finished)}\n`;
  };
  const rootIndex = argv.indexOf("--root");
  const rootValue = rootIndex >= 0 ? argv[rootIndex + 1] : undefined;
  // PF-34: `--add-review-unit` adds the Critic review unit to a feature registered before it existed.
  const addReviewUnit = argv.length === 3 && argv[2] === "--add-review-unit";
  // D165-CDR: `--add-diagnostic-evidence <path>` registers Critic diagnostic evidence in the feature manifest.
  const addDiagnostic = argv.length === 4 && argv[2] === "--add-diagnostic-evidence" && typeof argv[3] === "string" && argv[3] !== "" && !argv[3].startsWith("--");
  // `--add-verify-evidence <path>` registers a passing candidate-bound Verify evidence file as candidate evidence (feature-close audit route).
  const addVerify = argv.length === 4 && argv[2] === "--add-verify-evidence" && typeof argv[3] === "string" && argv[3] !== "" && !argv[3].startsWith("--");
  // PF-94: `--add-review-lineage --packet <packetId>` registers the lineage record of a consumed course round.
  const addLineage = argv.length === 5 && argv[2] === "--add-review-lineage" && argv[3] === "--packet" && /^[a-f0-9]{32}$/u.test(argv[4] ?? "");
  // PF-94: `--add-delta-request <input.json>` builds, writes and registers the delta request of the next Critic round.
  // C30d: the optional `--confirm-full-round` is the Coordinator's explicit yes to a delta request whose impactAmbiguous is true (the next round is then a FULL round).
  const addDelta = (argv.length === 4 || (argv.length === 5 && argv[4] === "--confirm-full-round")) && argv[2] === "--add-delta-request" && typeof argv[3] === "string" && argv[3] !== "" && !argv[3].startsWith("--");
  const writeSkeleton = argv.length === 4 && argv[2] === "--write-delta-skeleton" && typeof argv[3] === "string" && argv[3] !== "" && !argv[3].startsWith("--");
  // ADR-0095: `--add-spec-addendum <approval record>` registers a PO-approved Spec addendum and its approval record.
  const addAddendum = argv.length === 4 && argv[2] === "--add-spec-addendum" && typeof argv[3] === "string" && argv[3] !== "" && !argv[3].startsWith("--");
  // C30I-S3: `--root <root> --supersedes <predecessor feature id>` registers the successor of a DISCARDED feature with its predecessor written into the manifest.
  const withSupersedes = argv.length === 4 && argv[2] === "--supersedes" && typeof argv[3] === "string" && argv[3] !== "" && !argv[3].startsWith("--");
  if ((argv.length !== 2 && !addReviewUnit && !addDiagnostic && !addVerify && !addLineage && !addDelta && !writeSkeleton && !addAddendum && !withSupersedes) || rootIndex !== 0 || typeof rootValue !== "string" || rootValue === "" || rootValue.startsWith("--")
    || (featureSelector !== null && (!(addLineage || addDelta || writeSkeleton) || featureSelector === "" || featureSelector.startsWith("--")))) {
    out(`${JSON.stringify({ schema: "pipeline.feature-package-registration.v1", status: "refused", code: "FPR-ARGS", reason: "usage: register-feature-package.mjs --root <root> [--supersedes <predecessor feature id> | --add-review-unit |--add-diagnostic-evidence <path> | --add-verify-evidence <path> | --add-review-lineage --packet <packetId> [--feature <feature id>] | --write-delta-skeleton <input.json> [--feature <feature id>] | --add-delta-request <input.json> [--confirm-full-round] [--feature <feature id>] | --add-spec-addendum <approval record>]" })}\n`);
    return 2;
  }
  let root;
  try { root = realpathSync(resolve(rootValue)); if (!statSync(root).isDirectory()) throw new Error("not a directory"); }
  catch {
    out(`${JSON.stringify({ schema: "pipeline.feature-package-registration.v1", status: "refused", code: "FPR-ARGS", reason: "--root does not resolve to a directory" })}\n`);
    return 2;
  }
  stagingRoot = root;
  if (commit) {
    // Before any write: a commit of exactly the registration paths is only honest when the index holds nothing else.
    const others = otherStagedPaths(root);
    if (others === null || others.length > 0) {
      out(`${JSON.stringify({ schema: "pipeline.feature-package-registration.v1", status: "refused", code: "FPR-COMMIT-STAGED-OTHER", reason: others === null ? "git could not list the staged paths" : `--commit needs an index with nothing else staged; already staged: ${others.slice(0, 8).join(", ")}${others.length > 8 ? ", ..." : ""}`, repair: "commit or unstage those paths first (git restore --staged -- <path>), or register with --stage and commit by hand; nothing was written" })}\n`);
      return 2;
    }
  }
  const read = readState(root);
  if (read?.status !== "ok") {
    out(`${JSON.stringify({ schema: "pipeline.feature-package-registration.v1", status: "refused", code: "FPR-NO-APPROVED-PLAN", reason: "the project authority State is unavailable; run set-feature, submit-plan, present-plan and approve-plan first", stateStatus: read?.status ?? null })}\n`);
    return 2;
  }
  if (writeSkeleton) {
    const written = writeCriticDeltaSkeleton({ root, inputPath: argv[3], state: read.state, ...(featureSelector === null ? {} : { featureId: featureSelector }) });
    out(emit(written));
    return written.status === "refused" || commitFailed ? 2 : 0;
  }
  if (addDelta) {
    const added = addCriticDeltaRequest({ root, inputPath: argv[3], readAcceptedDeliveryContract, confirmFullRound: argv[4] === "--confirm-full-round", state: read.state, ...(featureSelector === null ? {} : { featureId: featureSelector }) });
    out(emit(added));
    return added.status === "refused" || commitFailed ? 2 : 0;
  }
  if (addAddendum) {
    const added = addSpecAddendum({ root, state: read.state, approvalPath: argv[3], readAcceptedDeliveryContract });
    out(emit(added));
    return added.status === "refused" || commitFailed ? 2 : 0;
  }
  if (addLineage) {
    const added = addCriticReviewLineage({ root, packetId: argv[4], readAcceptedDeliveryContract, ...(featureSelector === null ? {} : { featureId: featureSelector }) });
    out(emit(added));
    return added.status === "refused" || commitFailed ? 2 : 0;
  }
  if (addDiagnostic) {
    const added = addCriticDiagnosticEvidence({ root, state: read.state, path: argv[3], readAcceptedDeliveryContract });
    out(emit(added));
    return added.status === "refused" || commitFailed ? 2 : 0;
  }
  if (addVerify) {
    const added = addVerifyEvidence({ root, state: read.state, path: argv[3], readAcceptedDeliveryContract });
    out(emit(added));
    return added.status === "refused" || commitFailed ? 2 : 0;
  }
  if (addReviewUnit) {
    const added = addCriticReviewUnit({ root, state: read.state, readAcceptedDeliveryContract });
    out(emit(added));
    return added.status === "refused" || commitFailed ? 2 : 0;
  }
  const result = registerFeaturePackage({ root, state: read.state, readAcceptedDeliveryContract, ...(withSupersedes ? { supersedes: argv[3] } : {}) });
  const printed = result.status === "registered" || result.status === "already-registered" ? { ...result, ...commitPlan(root, result) } : result;
  out(emit(printed));
  return result.status === "refused" || commitFailed ? 2 : 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = runRegisterFeaturePackage(process.argv.slice(2));
}
