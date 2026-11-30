// SPDX-License-Identifier: SUL-1.0
// Guard module "push-prepare-cli-support" (layer 0), split out of push-prepare.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { pipelineOwnedRemedy } from "../lib/pipeline-owned-files.mjs";
import { LEGACY_STATE, NEUTRAL_STATE } from "../lib/project-authority.mjs";
import { isSuccessfulSpawn } from "../lib/successful-spawn.mjs";
import { statePath } from "./pipeline-state.mjs";
import { VERIFY_EVIDENCE_DEFAULT_PATH } from "../lib/verify-evidence-path.mjs";
import { EVIDENCE_FRESHNESS_CODES, evidenceFreshnessFailureCodes } from "../lib/evidence-freshness-codes.mjs";
import { evidenceCarriedForward } from "../lib/evidence-carry-forward-reader.mjs";
import { verifyEvidenceSatisfiesBoundary } from "../lib/verify-selection.mjs";
import { RELEASE_PROMOTION_DEFAULT_PATH, SECURITY_EVIDENCE_DEFAULT_PATH, validateReleasePromotionEnvelope } from "../lib/release-promotion-envelope.mjs";
import { DESTINATION_RE, DOCS_ONLY_PATH_PATTERNS, REMOTE_RE, isDocsOnlyPath } from "../lib/push-prepare-core.mjs";

export const USAGE = "Usage: push-prepare.mjs --by <name> --remote <remote> --destination refs/heads/<branch>";

export const PIPELINE_STATE_SCRIPT_PATH = fileURLToPath(new URL("./pipeline-state.mjs", import.meta.url));

export const PUSH_THREAT_MODEL_PATH = "project/push-threat-model.md";

export function readCandidateSource(dir, commit, path) {
  const listed = spawnSync("git", ["-C", dir, "ls-tree", "--name-only", commit, "--", path],
    { encoding: "utf8", shell: false, timeout: 5000 });
  if (listed.status !== 0) throw new Error("candidate source tree unavailable");
  if (String(listed.stdout).trim() === "") return null;
  const shown = spawnSync("git", ["-C", dir, "show", `${commit}:${path}`],
    { encoding: null, shell: false, timeout: 5000, maxBuffer: 1048576 });
  if (shown.status !== 0 || !Buffer.isBuffer(shown.stdout)) throw new Error("candidate source bytes unavailable");
  return shown.stdout;
}

export function readCandidateState(dir, commit, readSource) {
  try {
    const selected = relative(resolve(dir), statePath(dir)).split(sep).join("/");
    const present = [...new Set([selected, NEUTRAL_STATE, LEGACY_STATE])]
      .map(path => readSource(path)).filter(bytes => bytes !== null);
    if (present.length !== 1) return { status: "unavailable" };
    return { status: "ok", state: JSON.parse(present[0].toString("utf8")) };
  } catch { return { status: "unavailable" }; }
}

export function parseArgs(argv) {
  // A Codex run copied `--close` from the flow document, added the push flags, and got only the usage line back.
  if (argv.includes("--close")) return { error: "push-prepare.mjs --close takes no other flag: run it alone, after the signed push." };
  const values = {};
  let checkpoint = false;
  for (let index = 0; index < argv.length; index += 2) {
    const flag = argv[index];
    // `--checkpoint` is the one value-less flag (slim feature-checkpoint profile).
    if (flag === "--checkpoint") {
      checkpoint = true;
      index -= 1;
      continue;
    }
    const value = argv[index + 1];
    if (typeof flag !== "string" || !flag.startsWith("--") || typeof value !== "string" || value.startsWith("--")) {
      return { error: USAGE };
    }
    values[flag.slice(2)] = value;
  }
  if (typeof values.by !== "string" || values.by.trim() === "") return { error: `${USAGE}\n--by is required and must be non-empty.` };
  if (!REMOTE_RE.test(values.remote ?? "")) return { error: `${USAGE}\n--remote must be a safe remote name.` };
  if (!DESTINATION_RE.test(values.destination ?? "")) return { error: `${USAGE}\n--destination must be a full refs/heads/<branch> ref.` };
  const parsed = { by: values.by, remote: values.remote, destination: values.destination };
  if (checkpoint) parsed.checkpoint = true;
  return parsed;
}

export function gitOutput(dir, args, deps) {
  const spawn = deps.spawn ?? spawnSync;
  const result = spawn("git", ["-C", dir, ...args], { encoding: "utf8" });
  if (!isSuccessfulSpawn(result) || typeof result.stdout !== "string") return null;
  return result.stdout.trim();
}

/** Untrimmed `git status --porcelain` output (see `foldPendingPushApprovalWrite`'s use). */
export function rawGitStatus(dir, deps) {
  const spawn = deps.spawn ?? spawnSync;
  const result = spawn("git", ["-C", dir, "status", "--porcelain"], { encoding: "utf8" });
  if (!isSuccessfulSpawn(result) || typeof result.stdout !== "string") return null;
  return result.stdout;
}

export function resolveHeadCommit(dir, deps = {}) {
  if (typeof deps.gitHead === "function") return deps.gitHead(dir);
  return gitOutput(dir, ["rev-parse", "HEAD"], deps);
}

export function checkWorkingTreeClean(dir, deps = {}) {
  const status = typeof deps.gitStatus === "function" ? deps.gitStatus(dir) : gitOutput(dir, ["status", "--porcelain"], deps);
  if (status === null) {
    return { id: "working-tree-clean", ok: false, message: "could not determine working-tree status (git status --porcelain failed).", remedy: "git status" };
  }
  if (status !== "") {
    return { id: "working-tree-clean", ok: false, message: "the working tree is not clean.", remedy: pipelineOwnedRemedy(status, dir) ?? "git status  # then commit or stash the listed changes" };
  }
  return { id: "working-tree-clean", ok: true, message: "working tree is clean." };
}

export function readJson(path, deps) {
  try {
    const raw = (deps.readFile ?? readFileSync)(path, "utf8");
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

/** Returns the exact bytes and parsed projection of one consumer input. */
function readEvidenceInput(path, deps) {
  try {
    const raw = (deps.readFile ?? readFileSync)(path, "utf8");
    return { raw, data: JSON.parse(raw) };
  } catch {
    return null;
  }
}

/**
 * Matches `checkEvidenceFreshness()` in `guard-push.mjs` (`exitCode === 0` and
 * `commit === sourceCommit`) exactly -- never a looser approximation. This is
 * the ONLY contract this function checks; it does not reproduce the deeper
 * `checkSecurityEvidenceBinding()` policy-completeness checks guard-push.mjs
 * additionally runs for `evidence/security-latest.json` when a security gate
 * is configured, so a green result here is necessary, not sufficient, for
 * that file -- the same freshness floor both evidence files share.
 *
 * NVA-J-PUSHPREPGATE: `pushPrepareReport()` below calls this for
 * `evidence/security-latest.json` ONLY when `isSecurityGateActive()` says the
 * gate is actually configured and not `"off"` -- mirroring guard-push.mjs's
 * own `securityGate && securityGate.mode !== "off"` condition, so
 * `gates.security: "off"` genuinely removes the requirement here too, rather
 * than being demanded unconditionally regardless of the setting.
 */
/**
 * Resolves the remedy for a stale/missing evidence file to the PROJECT'S OWN
 * calibrated `verify` command -- never a path hardcoded to this repository's
 * own source-only tree layout (AC-11, the consumer-safe-path checker under
 * this repository's own build tooling). Reuses the same calibration-tier
 * resolver `security-scan.mjs` already routes
 * through (`resolveAuthorityArtifactPath`, `../lib/project-authority.mjs`)
 * rather than inventing a second calibration reader. An absent, unreadable, or
 * malformed calibration -- or one with no `verify` key -- degrades honestly:
 * it never invents a command and never falls back to a source-only path.
 */
export function resolveVerifyRemedyPlan(dir, relPath, deps = {}) {
  // C23 (Claude greenfield): "the configured producer" named nothing the run could find, so it reported the producer as not configured and stopped.
  if (relPath !== "evidence/verify-latest.json") return { kind: "manual", reason: `Run node ${JSON.stringify(fileURLToPath(new URL("./security-scan.mjs", import.meta.url)))} --root ${JSON.stringify(dir)} --remote <push-remote> once HEAD is final: it writes ${relPath} bound to the push remote for the current HEAD (a local-only scan without --remote is refused by guard-push). Verify preparation does not regenerate security evidence, and a feature close writes it on its own.` };
  const script = fileURLToPath(new URL("./verify-evidence-producer.mjs", import.meta.url));
  const base = typeof deps.verifyBase === "string" && deps.verifyBase.trim() && !deps.verifyBase.startsWith("-") ? deps.verifyBase : null;
  return {
    kind: "verify-evidence-repair",
    prepare: { executable: "node", argv: [script, "--root", dir, "--prepare"] },
    prerequisite: "Review and commit the generated consumer adapter before producing evidence at the resulting candidate.",
    produce: { executable: "node", argv: [script, "--root", dir, "--mode", "push", ...(base ? ["--base", base] : []), "--out", relPath], executableNow: base !== null, unresolvedInputs: base ? [] : ["verified-base"] },
  };
}

// N24 (PO tile answer 2026-11-01): when the push needs a Critic-bound Verify, --mode push refuses the Critic carry input (VEP-CRITIC-CARRY-INPUT).
// The route that worked for a consumer is release mode with the same base and carry inputs and a fresh output file; the producer never overwrites.
const CRITIC_BOUND_VERIFY_RELEASE_ROUTE = "If the push needs a Critic-bound Verify (--critic-packet-id with --critic-evidence-feature-id), --mode push refuses it (VEP-CRITIC-CARRY-INPUT): run the same command with --mode release and those Critic inputs and --out evidence/verify-latest.json instead. The producer never overwrites, so move an existing evidence/verify-latest.json aside first.";

export function resolveVerifyRemedy(dir, relPath, deps = {}) {
  const plan = resolveVerifyRemedyPlan(dir, relPath, deps);
  if (plan.kind === "manual") return plan.reason;
  const render = action => [action.executable, ...action.argv.map(value => JSON.stringify(value))].join(" ");
  return `${render(plan.prepare)}\n${plan.prerequisite}\n${plan.produce.executableNow ? render(plan.produce) : "No verified base is known here. A project that was never pushed has none: do not guess one and do not stop for it. Finish the feature close first; its closed-local result names the exact Critic-bound command in its pushEvidence field. Only a push without a Critic-bound Verify invokes verify-evidence-producer.mjs with --root, --mode push, --base and --out; never invoke the product verify command as an evidence writer."}\n${CRITIC_BOUND_VERIFY_RELEASE_ROUTE}`;
}

/**
 * C72b C1 (C28; AC-264 is the closest existing accepted criterion): the close's full Verify is reused when every path changed since the commit it verified is documentation
 * (lib/push-prepare-core.mjs `isDocsOnlyPath`). Read-only; any doubt (a red record, a record that is not an ancestor of HEAD, an unreadable diff, one other path) is `{ carried: false }`.
 * The shared carry-forward reader that guard-push and the pre-push hook call does not know this class, so this reuse is the readback of push preparation only.
 */
export function docsOnlyVerifyCarry({ root, record, candidateCommit } = {}, deps = {}) {
  const full = /^[0-9a-f]{40}$/u;
  if (record?.exitCode !== 0 || !full.test(record?.commit ?? "") || !full.test(candidateCommit ?? "") || record.commit === candidateCommit) return { carried: false };
  if (gitOutput(root, ["merge-base", "--is-ancestor", record.commit, candidateCommit], deps) === null) return { carried: false };
  const listed = gitOutput(root, ["diff", "--name-only", "-z", "--no-renames", record.commit, candidateCommit], deps);
  const passed = gitOutput(root, ["rev-list", "--reverse", `${record.commit}..${candidateCommit}`], deps);
  const verifiedTree = gitOutput(root, ["rev-parse", `${record.commit}^{tree}`], deps);
  if (listed === null || passed === null || verifiedTree === null) return { carried: false };
  const changedPaths = [...new Set(listed.split("\0").filter(Boolean))].sort();
  if (changedPaths.length === 0 || !changedPaths.every(isDocsOnlyPath)) return { carried: false };
  return { carried: true, reason: "DOCS-ONLY", passedOverCommits: passed.split("\n").filter(Boolean),
    provenance: { reuse: "the close's Verify: every path changed since it is documentation", verifiedCommit: record.commit, verifiedTree, changedPaths, pathClasses: DOCS_ONLY_PATH_PATTERNS.map((pattern) => pattern.source) } };
}

export function checkEvidenceFreshness(id, relPath, dir, headCommit, deps = {}) {
  const path = join(dir, relPath);
  const evidenceInput = readEvidenceInput(path, deps);
  const data = evidenceInput?.data ?? null;
  const remedy = resolveVerifyRemedy(dir, relPath, deps);
  const remedyPlan = resolveVerifyRemedyPlan(dir, relPath, deps);
  // The verdict (which failure, in which order) comes from the shared function; this function keeps its messages, remedies and I/O.
  let promotedFrom = null;
  let promotedVia = "release-promotion-envelope";
  const promotedByEnvelope = () => {
    const promotionPath = join(dir, RELEASE_PROMOTION_DEFAULT_PATH);
    const promotionEnvelope = deps.promotionEnvelope ?? readJson(promotionPath, deps);
    if (promotionEnvelope === null) return false;
    const validator = deps.validateReleasePromotionEnvelope ?? validateReleasePromotionEnvelope;
    const verifyInput = id === "verify-evidence"
      ? evidenceInput
      : readEvidenceInput(join(dir, VERIFY_EVIDENCE_DEFAULT_PATH), deps);
    const securityInput = id === "security-evidence"
      ? evidenceInput
      : readEvidenceInput(join(dir, SECURITY_EVIDENCE_DEFAULT_PATH), deps);
    const validation = verifyInput && securityInput ? validator(promotionEnvelope, {
      repoDir: dir,
      targetBoundary: "push",
      // Re-read and explicitly bind both canonical consumer inputs.
      verifyEvidence: verifyInput.data,
      securityEvidence: { path: SECURITY_EVIDENCE_DEFAULT_PATH, raw: securityInput.raw, data: securityInput.data },
      deps,
    }) : { ok: false, reason: "promotion-input-missing" };
    return validation.ok && validation.sourceCommit === data.commit && validation.recordCommit === headCommit;
  };
  // Candidate 19 (active by default): a record bound to an earlier commit is also carried across evidence-only commits when the closed
  // evidence set, the unchanged product tree, the ancestor check and (for Security) a clean secret scan of the passed-over commits all
  // hold. The readback names the passed-over commits so a reader can re-check them.
  let passedOver = [];
  let provenance = null;
  let productPathsRefusal = null;
  const promoted = () => {
    if (id !== "verify-evidence" && id !== "security-evidence") return false;
    if (promotedByEnvelope()) {
      promotedFrom = data.commit;
      return true;
    }
    let carried = (deps.evidenceCarriedForward ?? evidenceCarriedForward)({
      root: dir, record: data, kind: id === "verify-evidence" ? "verify" : "security", candidateCommit: headCommit,
    });
    if (typeof carried.productPathsRefusal === "string") productPathsRefusal = carried.productPathsRefusal;
    // C72b C1 (C28): a Verify record is also reused when only documentation changed since it.
    if (carried.carried !== true && id === "verify-evidence") {
      const docsOnly = (deps.docsOnlyVerifyCarry ?? docsOnlyVerifyCarry)({ root: dir, record: data, candidateCommit: headCommit }, deps);
      if (docsOnly?.carried === true) carried = { ...docsOnly, ...(productPathsRefusal === null ? {} : { productPathsRefusal }) };
    }
    if (carried.carried === true) {
      promotedFrom = data.commit;
      promotedVia = "evidence-only carry-forward";
      // C66-TJ2: a Verify record reused because the declared product set is byte-identical; the stored provenance is printed.
      if (carried.reason === "PRODUCT-SET-IDENTICAL" || carried.reason === "DOCS-ONLY") {
        promotedVia = carried.reason === "DOCS-ONLY" ? "docs-only carry-forward" : "product-set carry-forward";
        provenance = carried.provenance ?? null;
      }
      passedOver = Array.isArray(carried.passedOverCommits) ? carried.passedOverCommits : [];
      return true;
    }
    return false;
  };
  const [code] = evidenceFreshnessFailureCodes({
    data, expectedCommit: headCommit, promoted, isVerify: id === "verify-evidence",
    satisfiesPushBoundary: () => verifyEvidenceSatisfiesBoundary(data, "push"), firstOnly: true,
  });
  if (code === EVIDENCE_FRESHNESS_CODES.MISSING) return { id, ok: false, code, message: `${relPath} is missing or unreadable.`, remedy, remedyPlan };
  if (code === EVIDENCE_FRESHNESS_CODES.EXIT_NOT_ZERO) return { id, ok: false, code, message: `${relPath}: exitCode=${JSON.stringify(data.exitCode)} (expected 0).`, remedy, remedyPlan };
  if (code === EVIDENCE_FRESHNESS_CODES.STALE_COMMIT) return { id, ok: false, code, message: `${relPath}: commit=${JSON.stringify(data.commit)} is stale (HEAD is ${JSON.stringify(headCommit)}).${productPathsRefusal === null ? "" : ` productPaths ignored: ${productPathsRefusal}.`}`, remedy, remedyPlan };
  if (code === EVIDENCE_FRESHNESS_CODES.NOT_PUSH_BOUNDARY) return { id, ok: false, code, message: `${relPath}: Verify evidence was not produced for the push boundary.`, remedy: `${remedy} --mode push`, remedyPlan };
  if (promotedFrom !== null) {
    const passed = passedOver.length > 0 ? `; passed over ${passedOver.map((commit) => String(commit).slice(0, 8)).join(", ")}` : "";
    const stored = provenance === null ? "" : `; provenance ${JSON.stringify(provenance)}`;
    return { id, ok: true, message: `${relPath} is fresh and green at HEAD (promoted from ${promotedFrom.slice(0, 8)} via ${promotedVia}${passed}${stored}).`, ...(provenance === null ? {} : { provenance }),
      ...(promotedVia === "docs-only carry-forward" ? { caveat: "guard-push and the pre-push hook read the shared carry-forward, which does not yet name the documentation class: the push may still be refused for this Verify until that reader accepts the same class." } : {}) };
  }
  return { id, ok: true, message: `${relPath} is fresh and green at HEAD.` };
}
