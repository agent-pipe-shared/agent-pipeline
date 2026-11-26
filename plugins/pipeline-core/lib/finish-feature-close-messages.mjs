// SPDX-License-Identifier: SUL-1.0
// Helpers moved out of scripts/finish-feature.mjs without a behaviour change (C66 FFS): the dirty-tree route text of the one-shot close, the close commit facts and the evidence follow-up commit,
// the closed-local status facts (C66 CM) and the stop-free evidence writers (released rounds, dispatch projection, gate changes). Everything the closure of the close used to supply is an explicit parameter.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { listReleasedPacketsForFeature } from "./critic-packet-release.mjs";
import { resolveGitCommonDir } from "./po-key-directory.mjs";
import { closeDispatchProjectionBytes, projectCloseDispatches, readCloseDispatchInputs } from "./durable-evidence.mjs";
import { dirname, join, resolve } from "node:path";
import { armWriterCommitCapability, writerCommitSteps } from "./writer-commit-capability.mjs";
import { featureStatusVocabulary, readAcceptanceRecord } from "./close-acceptance-record.mjs";
import { prepareCloseAuditFollowUp } from "./audit-proof-collection.mjs";

// C30G-D2 (AC-108): ONE ordered route for every stop whose repair needs a CLEAN tree (a PO signature, an owned commit, a Verify of the committed candidate).
// A person who followed the old text ("commit them or move them") was sent into a hand edit of evidence. Null on a clean tree, so the plain repair stays as it was.
export function cleanTreeRouteOf({ runner, root, stateWriter, refuses, sign = null, then }) {
  const porcelain = runner("git", ["status", "--porcelain=v1", "--untracked-files=all"]);
  const dirty = porcelain?.status === 0 ? String(porcelain.stdout ?? "").split("\n").filter((line) => line !== "").map((line) => line.slice(3)) : [];
  if (dirty.length === 0) return null;
  const steps = [`(1) the Pipeline's own outputs go in with node ${join(dirname(stateWriter), "commit-pipeline-owned.mjs")} --root ${root} --agent (when it refuses with CPO-MANIFEST-EVIDENCE or CPO-FOREIGN-CHANGES, its result carries the repair to follow, git restore for a deleted or modified tracked file), everything else is moved out of the work tree, never deleted`];
  if (sign !== null) steps.push(`(${steps.length + 1}) ${sign} (the signature is made on the clean tree at the current HEAD: commit nothing between the signature and its command)`);
  steps.push(`(${steps.length + 1}) ${then}`);
  return `the work tree has ${dirty.length} uncommitted path(s) (${dirty.slice(0, 8).join(", ")}${dirty.length > 8 ? ", ..." : ""}) and ${refuses} refuses a dirty tree, so in this order: ${steps.join("; ")}`;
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
  const remoteSetup = declaredMode === "local-only" && remotes.length === 0 ? { declared: "local-only", status: "no-remote-yet", next: "add a remote (git remote add <name> <url>), then promote the calibration in its own commit with repository-mode-promote.mjs --root <repo> --to remote-tracked (no signature), then run the security scan with the remote present before the push." } : null;
  return { remotes, repositoryMode, remoteSetup };
}

// C42 (Bank-Audit trail): export a sanitized index of released/superseded Critic packets for this feature so auditors see discarded rounds in the bundle's evidenceIndex.
export function writeReleasedRoundsRecord({ root, evidenceDir, featureId, writeRepoJson }) {
  try {
    const commonDir = resolveGitCommonDir(root);
    const releasedRounds = commonDir === null ? [] : listReleasedPacketsForFeature({ controlRoot: join(commonDir, "agent-pipeline", "critic-packets"), featureId });
    if (releasedRounds.length > 0) {
      writeRepoJson(root, `${evidenceDir}/critic/released-rounds.json`, { schema: "pipeline.critic-released-rounds.v1", featureId, rounds: releasedRounds });
    }
  } catch { /* non-fatal: never block close */ }
}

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
