// SPDX-License-Identifier: SUL-1.0
import { spawnSyncClosed } from "./sync-process.mjs";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { captureEvidence, findResidualHostPath, formatArtifact, redactResidualHostPaths, redactText } from "./capture-evidence-core.mjs";
import { validateVerifySuiteReceipt } from "./verify-resume.mjs";
import {
  CAPTURED_ASSURANCE,
  CRITIC_DIAGNOSTIC_SCHEMA,
  DERIVED_ASSURANCE,
  diagnosticDigest,
  diagnosticEvidenceLocation,
  diagnosticPath,
  fullVerifyExecutionRefusal,
  inspectCriticVerifyDiagnostic,
  newDiagnosticPath,
  readDiagnosticArtifact,
  validateCriticDiagnostic,
} from "./critic-diagnostic-evidence.mjs";
import { deriveRequiredCriticGuardrails } from "./critic-required-guardrails.mjs";
import { classifyEvidenceOnlyFollowers } from "./critic-course-admission.mjs";

const OID = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u;
function fail(code, message = code) { const error = new Error(message === code ? code : `${code}: ${message}`); error.code = code; throw error; }

function git(root, args) {
  const result = spawnSyncClosed("git", ["-C", root, ...args], { encoding: "utf8", maxBuffer: 16 * 1024 * 1024, timeout: 10000 });
  if (result.error || result.status !== 0) fail("CDI-GIT");
  return result.stdout;
}

/**
 * C72 W2-K2 (C44, C31): the Pipeline's own evidence commit, made by the delta driver only when it is run with --commit. The named paths are staged by force (evidence sits under ignored
 * folders) and committed with the message file the driver wrote (subject, blank line, trailers); `--` limits the commit to those paths, so nothing else in the index rides along.
 * Every path is repository-relative; never throws: `{ ok: true }` or `{ ok: false, detail }`.
 */
export function commitEvidencePaths({ root, paths, messagePath }) {
  const relative = (path) => typeof path === "string" && path !== "" && !path.startsWith("-") && !path.startsWith("/") && !/^[A-Za-z]:/u.test(path) && !path.split(/[\\/]/u).includes("..");
  if (!Array.isArray(paths) || paths.length === 0 || !paths.every(relative) || !relative(messagePath)) return { ok: false, detail: "the commit paths and the message file must be repository-relative" };
  const run = (args) => spawnSyncClosed("git", ["-C", root, ...args], { encoding: "utf8", maxBuffer: 16 * 1024 * 1024, timeout: 60000 });
  for (const args of [["add", "-f", "--", ...paths], ["commit", "-F", messagePath, "--", ...paths]]) {
    const done = run(args);
    if (done.error || done.status !== 0) return { ok: false, detail: String(done.error?.message ?? (done.stderr || done.stdout)).trim().slice(0, 400) };
  }
  return { ok: true };
}

function candidateBinding(root, candidate) {
  const commit = git(root, ["rev-parse", "--verify", `${candidate}^{commit}`]).trim();
  const tree = git(root, ["rev-parse", `${commit}^{tree}`]).trim();
  if (!OID.test(commit) || !OID.test(tree)) fail("CDI-CANDIDATE");
  return { commit, tree };
}

function source(root, candidate, path) {
  diagnosticPath(path);
  return { path, sha256: diagnosticDigest(git(root, ["show", `${candidate}:${path}`])) };
}

/**
 * C30d (PO report on Claude Code, 2026-11-16): the refusal named only the code, and the commonest cause is an order trap, not a dirty tree: a commit made after the correction
 * commit leaves HEAD behind the candidate the delta route selects, so no diagnostic could be produced for it and the delta verb then found none (FPR-DELTA-NO-DIAGNOSTIC).
 * C30F-G2: followers that are all evidence-only (the export or the lineage of the previous round, a registration) no longer refuse, see `followerRefusal`; what still refuses is a
 * follower that is not evidence-only, a HEAD that is not a descendant of the candidate, or a tracked tree that differs from HEAD, and the message says which of them it is and what to do.
 */
function dirtyCandidateRefusal(root, bound, afterCapture = false, followerRefusal = null) {
  const head = git(root, ["rev-parse", "HEAD"]).trim();
  if (afterCapture) fail("CDI-DIRTY-CANDIDATE", `HEAD or the tracked tree changed while the command ran (the candidate is ${bound.commit.slice(0, 12)}); the command must not modify tracked files or move HEAD. The capture log was already written under evidence/; remove it before the next attempt.`);
  if (head !== bound.commit && followerRefusal === null) fail("CDI-DIRTY-CANDIDATE", `the working tree differs from HEAD ${head.slice(0, 12)}, the candidate ${bound.commit.slice(0, 12)} plus evidence-only commits: commit or remove the tracked changes first (git diff --name-only HEAD names them), then run this command again. Nothing was written.`);
  if (head !== bound.commit) {
    let followers = null;
    try { followers = Number.parseInt(git(root, ["rev-list", "--count", `${bound.commit}..${head}`]).trim(), 10); } catch { followers = null; }
    const why = followerRefusal.reason === "not-a-descendant" ? `HEAD is not a descendant of the candidate (rewritten or unrelated history)`
      : followerRefusal.reason === "no-feature" ? `the spec path ${followerRefusal.specPath} does not lie under specs/<feature-id>/, so no follower commit can be classified as evidence-only`
        : followerRefusal.reason === "touches-bound-source" ? `the commits after the candidate change the spec or a guardrail it binds`
          : followerRefusal.offending ? `commit ${followerRefusal.offending.slice(0, 12)} after the candidate is not an evidence-only commit` : `the commits after the candidate could not be read`;
    fail("CDI-DIRTY-CANDIDATE", `HEAD ${head.slice(0, 12)} is not the candidate ${bound.commit.slice(0, 12)}${Number.isInteger(followers) && followers > 0 ? `; ${followers} commit(s) follow the candidate` : ""}, and ${why}. The diagnostic is produced while HEAD is the candidate, or while every commit after it is an evidence-only commit (a manifest registration, the export of a consumed review, a disposition addendum) and the tracked tree is clean (register-feature-package.mjs --help, "Critic delta request route"). Otherwise produce it right after the correction commit and BEFORE any commit that is not evidence-only, or from a clean checkout of exactly the candidate (a detached checkout of ${bound.commit} used as --root), then place its log and its diagnostic file in this checkout under the same evidence paths and register them. Nothing was written.`);
  }
  fail("CDI-DIRTY-CANDIDATE", `the working tree differs from the candidate ${bound.commit.slice(0, 12)}: commit or remove the tracked changes first (git diff --name-only ${bound.commit.slice(0, 12)} names them), then run this command again. Nothing was written.`);
}

/**
 * C41: resolve the feature package id at `candidateCommit` for `specPath`.
 * When the approved Spec stayed in an earlier dated folder (e.g. `specs/2026-10-26-feat/spec.md`)
 * while the registered package lives at `specs/feat/lifecycle.json`, match the unique package
 * manifest at `candidateCommit` that binds `specPath` as its `spec` artifact (mirroring
 * `packageFeatureIdForSpec` in `critic-dispatch-preflight.mjs`).
 */
const PACKAGE_FEATURE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/u;
function resolveFeatureIdForSpec(root, candidateCommit, specPath) {
  const folder = /^specs\/([A-Za-z0-9][A-Za-z0-9._-]*)\//u.exec(specPath)?.[1];
  if (folder === undefined) return undefined;
  const manifest = (id) => {
    try { return JSON.parse(git(root, ["show", `${candidateCommit}:specs/${id}/lifecycle.json`])); }
    catch { return null; }
  };
  if (manifest(folder) !== null) return folder;
  let listed = "";
  try { listed = git(root, ["ls-tree", "-r", "--name-only", candidateCommit, "--", "specs"]); }
  catch { return folder; }
  const ids = listed.split("\n")
    .map((line) => /^specs\/([^/]+)\/lifecycle\.json$/u.exec(line.trim())?.[1])
    .filter((id) => typeof id === "string" && PACKAGE_FEATURE_ID.test(id) && id !== folder)
    .slice(0, 512);
  const bound = ids.filter((id) => {
    const value = manifest(id);
    return value?.feature?.id === id && Array.isArray(value.artifacts)
      && value.artifacts.some((artifact) => artifact?.class === "spec" && artifact.path === specPath);
  });
  return bound.length === 1 ? bound[0] : folder;
}

/**
 * C30F-G2: the HEAD a diagnostic may be produced at is the candidate itself, or a descendant whose every follower commit the course classifier
 * (`classifyEvidenceOnlyFollowers`, critic-course-admission.mjs) calls evidence-only and that leaves the bound spec and guardrails byte-identical.
 * Returns null when HEAD is admitted, otherwise the follower refusal for `dirtyCandidateRefusal`.
 */
function followerRefusal(root, bound, head, specPath, guardrailPaths) {
  if (head === bound.commit) return null;
  const featureId = resolveFeatureIdForSpec(root, bound.commit, specPath);
  if (featureId === undefined) return { reason: "no-feature", specPath };
  const classified = classifyEvidenceOnlyFollowers({ repoRoot: root, featureId, candidateCommit: bound.commit, headCommit: head });
  if (!classified.ok) return { reason: classified.reason, offending: classified.offending };
  const boundPaths = [specPath, ...guardrailPaths];
  if (git(root, ["diff", "--name-only", bound.commit, head, "--", ...boundPaths]).trim() !== "") return { reason: "touches-bound-source" };
  return null;
}

/**
 * C66 TF3B (ADR-0122 Decision 3, AC-175): whether the receipt the caller found may stand in for the targeted run. Every condition is re-checked here whatever the finder did: a sealed, valid
 * `configured-verify` receipt of exactly this candidate, passing, with an untruncated log whose bytes and hash are the receipt's own, and a 64-hex receipt digest. Anything else runs the suite.
 */
function derivableReceipt(derived, bound) {
  try {
    const { receipt, logBytes, receiptSha256 } = derived;
    return validateVerifySuiteReceipt(receipt).ok === true && receipt.suite === "configured-verify" && receipt.exitCode === 0 && /^[a-f0-9]{64}$/u.test(receiptSha256) && receipt.receiptSha256 === receiptSha256
      && receipt.candidate.commit === bound.commit && receipt.candidate.tree === bound.tree && receipt.log.truncated === false
      && Buffer.isBuffer(logBytes) && logBytes.length === receipt.log.byteLength && diagnosticDigest(logBytes) === receipt.log.fileSha256;
  } catch { return false; }
}

/**
 * The derived log: the receipt's combined log redacted exactly as a capture redacts its output (repository root, home, host-path shapes, then the residual backstop), under the capture's identity lines, the
 * two derived header lines and an explicit EMPTY stderr section: the receipt keeps one combined stream and a split is never invented. Written like the capture's log: never over an existing file.
 */
function writeDerivedLog({ root, logPath, command, label, bound, derived }) {
  const home = homedir();
  const quote = (token) => (/\s/u.test(token) ? JSON.stringify(token) : token);
  const artifact = redactResidualHostPaths(formatArtifact({ command: redactText(command.map(quote).join(" "), root, home), label, exitCode: 0, stdout: redactText(derived.logBytes.toString("utf8"), root, home), stderr: "", identity: { head: bound.commit, tree: bound.tree, dirty: "false" } })
    .replace("dirty: false\n--- stdout ---\n", () => `dirty: false\nassurance: ${DERIVED_ASSURANCE}\nreceiptSha256: ${derived.receiptSha256}\n--- stdout ---\n`));
  const residual = findResidualHostPath(artifact);
  if (residual) fail("CDI-DERIVED-HOST-PATH", `a surviving absolute host path (shape: ${residual.name}) was found in the derived log at character offset ${residual.offset}. No file was written.`);
  const target = resolve(root, logPath);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, artifact, { flag: "wx", mode: 0o600 });
  return { exitCode: 0 };
}

/**
 * C73 S4c: the guardrail paths of the ACCEPTED earlier diagnostics of this round, for a re-run that gives no --base (the producer then derives nothing and the preflight refused the result again).
 * Accepted means: registered in the manifest of the feature the log path belongs to, bound to exactly this candidate commit and tree, and passing the validator. Any other file adds nothing; never throws.
 */
export function acceptedEarlierGuardrailPaths({ root, bound, logPath }) {
  try {
    const featureId = diagnosticEvidenceLocation(logPath)?.featureId;
    if (typeof featureId !== "string") return [];
    const manifest = JSON.parse(readFileSync(join(root, "specs", featureId, "lifecycle.json"), "utf8"));
    const paths = new Set();
    for (const entry of Array.isArray(manifest?.artifacts) ? manifest.artifacts : []) {
      const path = entry?.path;
      if (typeof path !== "string" || !path.endsWith(".json") || diagnosticEvidenceLocation(path)?.featureId !== featureId) continue;
      try {
        const value = JSON.parse(readDiagnosticArtifact(root, path).toString("utf8"));
        if (value?.schema !== CRITIC_DIAGNOSTIC_SCHEMA || value.candidate?.commit !== bound.commit || value.candidate?.tree !== bound.tree) continue;
        validateCriticDiagnostic(value, { root, candidate: bound });
        for (const row of value.guardrails) paths.add(row.path);
      } catch { /* a file that does not read or validate is no accepted diagnostic */ }
    }
    return [...paths].sort();
  } catch { return []; }
}

/**
 * Execute, capture and bind an actual targeted run. No caller-supplied success flag.
 * `derivedReceipt` ({ receipt, logBytes, receiptSha256 }, found by the Verify producer's `findReusableProductReceipt`) lets the result be derived from a Verify receipt of this exact candidate and command
 * instead of a second suite run; the assurance is then `verify-receipt-derived`. A receipt that does not pass `derivableReceipt`, or a HEAD that is neither the candidate nor the candidate plus evidence-only commits, runs the suite as before.
 */
export function produceCriticDiagnostic({ root, candidate = "HEAD", baseRef = undefined, specPath, guardrailPaths = [], command, label = "targeted-check", logPath, fullVerifyPath = null, pending = [], derivedReceipt = null, inheritEarlierGuardrails = false }) {
  const bound = candidateBinding(root, candidate);
  if (baseRef !== undefined) {
    let base;
    try { base = git(root, ["rev-parse", "--verify", `${baseRef}^{commit}`]).trim(); } catch { fail("CDI-BASE"); }
    if (!OID.test(base)) fail("CDI-BASE");
    try { guardrailPaths = deriveRequiredCriticGuardrails({ root, candidate: bound.commit, base, explicitGuardrails: guardrailPaths }).paths; }
    catch (error) { fail(error?.code ?? "CDI-GUARDRAIL-DERIVATION"); }
  } else if (inheritEarlierGuardrails) guardrailPaths = [...guardrailPaths, ...acceptedEarlierGuardrailPaths({ root, bound, logPath })]; // C73 S4c: add-only; the --base route is untouched
  const head = git(root, ["rev-parse", "HEAD"]).trim();
  const refused = followerRefusal(root, bound, head, specPath, [...new Set(guardrailPaths)]);
  if (refused !== null || git(root, ["diff", "--name-only", head, "--"]).trim() !== "") dirtyCandidateRefusal(root, bound, false, refused);
  newDiagnosticPath(root, logPath);
  if (diagnosticEvidenceLocation(logPath) === null || !Array.isArray(command) || command.length === 0) fail("CDI-CAPTURE-INPUT");
  // C21B: refused BEFORE the capture, otherwise the failed attempt leaves its log behind and the retry with the same names stops on CDI-OUTPUT-EXISTS.
  if (fullVerifyPath !== null && diagnosticEvidenceLocation(fullVerifyPath) === null) fail("CDI-PATH", `--full-verify ${fullVerifyPath} must lie under evidence/ or specs/<feature-id>/evidence/; move the Verify evidence there, or drop the flag and declare the gap with --pending full-verify. Nothing was written.`);
  const spec = source(root, bound.commit, specPath);
  const guardrails = [...new Set(guardrailPaths)].sort().map(path => source(root, bound.commit, path));
  // C72 W1-C (B26): `refused === null` here means HEAD is the candidate OR every commit after it is evidence-only and the bound spec and guardrails are unchanged (followerRefusal above, dirty tree refused before);
  // `derivableReceipt` binds the receipt to exactly the candidate's commit and tree, and the derived log names the candidate itself, so a receipt of another tree is never reused.
  const derived = derivedReceipt !== null && refused === null && derivableReceipt(derivedReceipt, bound);
  const captured = derived ? writeDerivedLog({ root, logPath, command, label, bound, derived: derivedReceipt }) : captureEvidence({ command, label, out: logPath, cwd: root, repoRoot: root });
  if (!derived && head !== bound.commit) {
    const absLog = resolve(root, logPath);
    const raw = readFileSync(absLog, "utf8");
    const annotated = raw.replace(/(dirty: (?:true|false)\n)(--- stdout ---\n)/u, `$1candidate: ${bound.commit} (tree ${bound.tree})\n$2`);
    if (annotated !== raw) writeFileSync(absLog, annotated, { mode: 0o600 });
  }
  if (git(root, ["rev-parse", "HEAD"]).trim() !== head || git(root, ["diff", "--name-only", head, "--"]).trim() !== "") dirtyCandidateRefusal(root, bound, true);
  const fullVerify = { status: "not-run", evidence: null };
  if (fullVerifyPath !== null) {
    const bytes = readDiagnosticArtifact(root, fullVerifyPath);
    const observed = inspectCriticVerifyDiagnostic(JSON.parse(bytes), bound);
    if (observed.execution !== "full") fail("CDI-FULL-VERIFY", fullVerifyExecutionRefusal(observed));
    fullVerify.status = observed.status; fullVerify.evidence = { path: fullVerifyPath, sha256: diagnosticDigest(bytes) };
  }
  const value = { schema: CRITIC_DIAGNOSTIC_SCHEMA, producer: "critic-diagnostic-evidence", assurance: derived ? DERIVED_ASSURANCE : CAPTURED_ASSURANCE, candidate: bound, spec, guardrails, fullVerify, targeted: { label, status: captured.exitCode === 0 ? "passed" : "failed", exitCode: captured.exitCode, log: { path: logPath, sha256: diagnosticDigest(readDiagnosticArtifact(root, logPath)) } }, pending: [...new Set([...pending, ...(fullVerify.status === "not-run" ? ["full-verify"] : [])])].sort() };
  validateCriticDiagnostic(value, { root, candidate: bound, spec, guardrails });
  return value;
}
