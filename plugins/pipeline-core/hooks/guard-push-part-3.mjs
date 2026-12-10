// SPDX-License-Identifier: SUL-1.0
// Guard module "guard-push-part-3" (layer 2), split out of guard-push.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { gateConfig } from "../lib/manifest.mjs";
import { authorizeRecordedPush, followUpRefusalSuffix, isMergedFollowUpRecord, withPushApprovalForDestination } from "../lib/critical-action-authorization.mjs";
import { criticalProofWaiverFor } from "../lib/critical-human-proof-policy.mjs";
import { discoverRepository } from "../lib/worktree-lifecycle.mjs";
import { derivePoGateRepositoryFingerprint } from "../lib/po-gate-authority.mjs";
import { checkExternalPushLedgerConsumption, externalPushLedgerGate } from "../lib/external-push-ledger.mjs";
import { dualEvaluateDecisionReference } from "../lib/decision-reference-dual-evaluation.mjs";
import { LEGACY_STATE, NEUTRAL_STATE } from "../lib/project-authority.mjs";
import { checkSecurityCompleteness } from "../lib/security-completeness-gate.mjs";
import { securityGateNotConfiguredRefusal } from "../lib/security-close-status.mjs";
import { resolveSecurityRemoteIdentity } from "../lib/security-remote-identity.mjs";
import { VERIFY_EVIDENCE_DEFAULT_PATH } from "../lib/verify-evidence-path.mjs";
import { verifyEvidenceSatisfiesBoundary } from "../lib/verify-selection.mjs";
import { EVIDENCE_FRESHNESS_CODES, evidenceFreshnessFailureCodes, freshnessCodeSuffix } from "../lib/evidence-freshness-codes.mjs";
import { evidenceCarriedForward } from "../lib/evidence-carry-forward-reader.mjs";
import { inspectCriticBoundVerify } from "../lib/critic-verify-readiness.mjs";
import { hasSealedMiniLowRiskClose, requiresPublicationReview } from "../lib/publication-review-requirement.mjs";
import { RELEASE_PROMOTION_DEFAULT_PATH, SECURITY_EVIDENCE_DEFAULT_PATH, validateReleasePromotionEnvelope } from "../lib/release-promotion-envelope.mjs";
import { attestationFailureDiagnostic, checkAnonymousPublicPush, fallbackProjectDir, globalChatPushApprovalBound, isTrustedGlobalChatWaiver, projectStateRelPath, sanitizedFaultDiagnostic } from "./guard-push-part-1.mjs";

export function evaluateProtectedPushGate(pCtx) {
/** Reads + JSON-parses an evidence file; returns {ok:true, data} | {ok:false, reason}. */
function readEvidence(relPath) {
  const p = join(pCtx.evDir, relPath);
  let raw;
  try {
    raw = readFileSync(p, "utf8");
  } catch {
    return { ok: false, reason: `${relPath} missing` };
  }
  let data;
  try {
    data = JSON.parse(raw);
  } catch (e) {
    return { ok: false, reason: `${relPath} is corrupted (invalid JSON: ${e.message})` };
  }
  return { ok: true, data, raw, relPath };
}

/** Read only the proposed push tree. A source lookup fault is never an absent package. */
function readPushedSource(path) {
  const listing = spawnSync("git", ["-C", pCtx.evDir, "ls-tree", "--name-only", pCtx.srcCommit, "--", path],
    { env: pCtx.procCtx?.env, encoding: "utf8", timeout: 5000 });
  if (listing.status !== 0) throw new Error("pushed source tree unavailable");
  if (String(listing.stdout).trim() === "") return null;
  const shown = spawnSync("git", ["-C", pCtx.evDir, "show", `${pCtx.srcCommit}:${path}`],
    { env: pCtx.procCtx?.env, encoding: null, timeout: 5000, maxBuffer: 1048576 });
  if (shown.status !== 0 || !Buffer.isBuffer(shown.stdout)) throw new Error("pushed source bytes unavailable");
  return shown.stdout;
}

function pushedStateRequiresReview() {
  const paths = [...new Set([projectStateRelPath(pCtx.evDir), NEUTRAL_STATE, LEGACY_STATE])];
  const present = paths.map(path => readPushedSource(path)).filter(bytes => bytes !== null);
  if (present.length !== 1) return true;
  try { return requiresPublicationReview(JSON.parse(present[0].toString("utf8")), { readSource: readPushedSource }); }
  catch { return true; }
}

function checkIndependentPublicationReview() {
  if (!pushedStateRequiresReview()) return [];
  const verify = readEvidence(VERIFY_EVIDENCE_DEFAULT_PATH);
  if (!verify.ok) return ["candidate-bound independent review and Verify evidence are unavailable"];
  const repository = discoverRepository(pCtx.evDir, { timeout: 5000 });
  const review = inspectCriticBoundVerify({ repoRoot: pCtx.evDir,
    gitCommonDir: repository.commonDir, head: pCtx.srcCommit, tree: resolveSourceTree(),
    worktreeState: "dirty", requireClean: false,
    evidencePath: VERIFY_EVIDENCE_DEFAULT_PATH, evidence: verify.data });
  if (!review.currentCheckoutOk) {
    if (hasSealedMiniLowRiskClose({ commonDir: repository.commonDir, headCommit: pCtx.srcCommit, headTree: resolveSourceTree(), repoDir: pCtx.evDir })) return [];
    return [`candidate-bound independent review and Verify are unavailable (${review.code})`];
  }
  return [];
}

/** The record class a carry-forward is decided for, or null for a path that is neither the Verify nor the Security record. */
function carryKindFor(relPath) {
  return relPath === VERIFY_EVIDENCE_DEFAULT_PATH ? "verify" : relPath === SECURITY_EVIDENCE_DEFAULT_PATH ? "security" : null;
}

/** The carry-forward decision for `record` at the pushed source commit; the reader never throws and answers each question once. */
function carryDecisionFor(kind, record) {
  return evidenceCarriedForward({ root: pCtx.evDir, record, kind, candidateCommit: pCtx.srcCommit });
}

/** Runs the shared exitCode===0 + commit===pushed-source check; returns failure reasons (empty = pass). */
function checkEvidenceFreshness(relPath) {
  const pFailures = [];
  const read = readEvidence(relPath);
  if (!read.ok) {
    pFailures.push(read.reason);
    return pFailures;
  }
  const { data } = read;
  // The verdict (which failure, in which order) comes from the shared function; the messages stay here.
  const promotedByEnvelope = () => {
    const promoRead = readEvidence(RELEASE_PROMOTION_DEFAULT_PATH);
    if (!promoRead.ok) return false;
    const verifyRead = relPath === VERIFY_EVIDENCE_DEFAULT_PATH
      ? read
      : readEvidence(VERIFY_EVIDENCE_DEFAULT_PATH);
    const securityRead = relPath === SECURITY_EVIDENCE_DEFAULT_PATH
      ? read
      : readEvidence(SECURITY_EVIDENCE_DEFAULT_PATH);
    if (!verifyRead.ok || !securityRead.ok) return false;
    const validation = validateReleasePromotionEnvelope(promoRead.data, {
      repoDir: pCtx.evDir,
      targetBoundary: "push",
      // Both inputs are re-read from their canonical paths.  Passing either
      // one implicitly was the substitution seam closed by envelope v2.
      verifyEvidence: verifyRead.data,
      securityEvidence: { path: SECURITY_EVIDENCE_DEFAULT_PATH, raw: securityRead.raw, data: securityRead.data },
    });
    return validation.ok && validation.sourceCommit === data?.commit && validation.recordCommit === pCtx.srcCommit;
  };
  // The evidence-only carry-forward (candidate 19, D4b/E3; active by default) is the second way a record bound to an earlier commit stays
  // fresh. Its refusal reason is shown next to the stable code, so a refused push says why the carry did not apply.
  let carryRefusal = null;
  const promoted = () => {
    if (promotedByEnvelope()) return true;
    const kind = carryKindFor(relPath);
    if (kind === null) return false;
    const decision = carryDecisionFor(kind, data);
    if (decision.carried === true) return true;
    carryRefusal = decision.reason;
    return false;
  };
  const codes = evidenceFreshnessFailureCodes({
    data: data ?? {}, expectedCommit: pCtx.srcCommit, promoted, isVerify: relPath === VERIFY_EVIDENCE_DEFAULT_PATH,
    satisfiesPushBoundary: () => verifyEvidenceSatisfiesBoundary(data, "push"),
  });
  if (codes.includes(EVIDENCE_FRESHNESS_CODES.EXIT_NOT_ZERO)) {
    pFailures.push(`${relPath}: exitCode=${JSON.stringify(data?.exitCode)} (expected 0)${freshnessCodeSuffix(EVIDENCE_FRESHNESS_CODES.EXIT_NOT_ZERO)}`);
  }
  if (codes.includes(EVIDENCE_FRESHNESS_CODES.STALE_COMMIT)) {
    pFailures.push(`${relPath}: commit=${JSON.stringify(data?.commit)} is stale (pushed source commit: ${pCtx.srcCommit})${freshnessCodeSuffix(EVIDENCE_FRESHNESS_CODES.STALE_COMMIT, carryRefusal)}`);
  }
  if (codes.includes(EVIDENCE_FRESHNESS_CODES.NOT_PUSH_BOUNDARY)) {
    pFailures.push(`${relPath}: Verify evidence was not produced for the push boundary${freshnessCodeSuffix(EVIDENCE_FRESHNESS_CODES.NOT_PUSH_BOUNDARY)}`);
  }
  if (relPath === VERIFY_EVIDENCE_DEFAULT_PATH && data?.selection?.execution === "impacted") {
    const base = data.selection.baseCommit;
    const ancestry = typeof base === "string" && base !== pCtx.srcCommit
      ? spawnSync("git", ["-C", pCtx.evDir, "merge-base", "--is-ancestor", base, pCtx.srcCommit], { env: pCtx.procCtx?.env, encoding: "utf8", timeout: 5000 })
      : null;
    if (ancestry === null || ancestry.status !== 0) {
      pFailures.push(`${relPath}: impacted Verify base is not a strict ancestor of the pushed source commit`);
    }
  }
  return pFailures;
}

function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

function validSha256(value) {
  return typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
}

// Memoized: `undefined` = not yet resolved. `checkSecurityEvidenceBinding` (v1, below)
// and the v2 call site (`checkSecurityCompleteness`'s caller, further down) both need "the
// pushed source commit's tree OID" -- this makes that ONE `git rev-parse ...^{tree}`
// call shared instead of each computing it independently (Finding 5, CYB-2F
// self-application Critic review 2026-07-30: the duplication was itself a hidden second
// source of truth for what "the pushed source tree" means, not just wasted work).
let cachedSourceTree;
function resolveSourceTree() {
  if (cachedSourceTree === undefined) {
    const tree = spawnSync("git", ["-C", pCtx.evDir, "rev-parse", `${pCtx.srcCommit}^{tree}`], { env: pCtx.procCtx?.env, encoding: "utf8", timeout: 5000 });
    cachedSourceTree = tree.status === 0 ? tree.stdout.trim() : null;
  }
  return cachedSourceTree;
}

function checkSecurityEvidenceBinding() {
  const pFailures = checkEvidenceFreshness("evidence/security-latest.json");
  const read = readEvidence("evidence/security-latest.json");
  if (!read.ok) return pFailures;
  const { data } = read;
  const sourceTree = resolveSourceTree();
  const candidate = data?.candidate;
  // A record carried across evidence-only commits (the same decision checkEvidenceFreshness took) is bound to the commit and the tree it
  // was produced for: the candidate must name exactly that commit and that tree, never the later commit. Anything else is exact as before.
  const carried = data?.commit !== pCtx.srcCommit ? carryDecisionFor("security", data) : null;
  const carriedBinding = carried?.carried === true ? carried : null;
  if (data?.schema !== "pipeline.security-evidence.v1") pFailures.push("evidence/security-latest.json: exact-candidate security evidence v1 is required");
  if (!candidate || candidate.status !== "clean") pFailures.push("evidence/security-latest.json: candidate binding is unavailable or dirty");
  if (candidate?.commit !== (carriedBinding?.evidenceCommit ?? pCtx.srcCommit)) pFailures.push("evidence/security-latest.json: candidate commit does not match the pushed source");
  if (!sourceTree || candidate?.tree !== (carriedBinding?.evidenceTree ?? sourceTree)) pFailures.push("evidence/security-latest.json: candidate tree does not match the pushed source");
  if (!validSha256(candidate?.inputSha256)) pFailures.push("evidence/security-latest.json: candidate input digest is invalid");
  if (candidate?.destination === "local-only") pFailures.push("evidence/security-latest.json: the security evidence was produced for a local-only repository without a remote and cannot be used for a push; configure a remote and rerun security-scan.mjs --remote <push remote> before pushing");
  if (!validSha256(candidate?.repositorySha256)) pFailures.push("evidence/security-latest.json: candidate repository identity is invalid");
  const remoteIdentity = resolveSecurityRemoteIdentity(pCtx.evDir, pCtx.pBind.remote);
  if (!remoteIdentity.ok) {
    pFailures.push("evidence/security-latest.json: push remote identity is unavailable or ambiguous; configure one push URL and rerun security-scan.mjs --remote <push remote>");
  } else if (candidate?.repositorySha256 !== remoteIdentity.repositorySha256) {
    pFailures.push("evidence/security-latest.json: candidate repository identity does not match the effective push destination; rerun security-scan.mjs --remote <push remote>");
  }
  if (!Number.isSafeInteger(candidate?.inventory?.entries) || candidate.inventory.entries < 0
    || candidate.inventory.symlinkPolicy !== "reject" || candidate.inventory.submodulePolicy !== "reject") {
    pFailures.push("evidence/security-latest.json: candidate inventory policy is invalid");
  }
  if (candidate?.snapshot?.method !== "git-detached-worktree.v1" || candidate.snapshot.verifiedBeforeAfter !== true) {
    pFailures.push("evidence/security-latest.json: immutable snapshot was not verified before and after scanning");
  }
  if (!validSha256(data?.policy?.configurationSha256) || !validSha256(data?.policy?.sha256)) {
    pFailures.push("evidence/security-latest.json: policy binding is invalid");
  }
  const { payloadSha256, ...payload } = data ?? {};
  if (!validSha256(payloadSha256) || payloadSha256 !== createHash("sha256").update(canonicalJson(payload)).digest("hex")) {
    pFailures.push("evidence/security-latest.json: payload digest is invalid");
  }
  return [...new Set(pFailures)];
}


const pFailures = [];
// PUSHWARN-1 (backlog: a warn security gate hard-blocks every push): security findings
// -- (b)/(b.2) below -- are collected separately so they can be dispatched under
// `gates.security.mode` instead of `gates.push.mode` (see header, step 5/7). `pSecGate`
// itself is assigned inside the try block below but declared here so the final dispatch,
// which runs after that block, can still read its mode.
const pSecFailures = [];
let pSecGate = null;

// ---- terminal fault boundary (PUSHBOUND-1 / issue #100 AC3) --------------------------
// Everything below builds `pFailures` for THIS authority-bearing evaluation. An
// exception escaping any of it must never fall through to Node's own default
// uncaught-exception exit (code 1 -- a WARNING in this hook family's semantics,
// exactly the outcome a configured BLOCKING gate must never produce on an
// unanticipated fault). The catch below maps any escape through the SAME mode
// dispatch the normal all-checks-collected path further down already uses
// (`pCtx.gate.mode === "warn"` stays non-blocking -- AC4 -- everything else fails
// closed), so a fault can never be MORE permissive than a genuine finding would
// have been.
try {
  // TEST-ONLY FAULT INJECTION (PUSHBOUND-1): guard-push.test.mjs invokes this file
  // as its own subprocess, so the only way to prove the catch below maps an
  // ARBITRARY escaped exception -- not merely one of the already-guarded bad shapes
  // the PG11* fixtures pin -- to the correct exit code is to make this exact
  // evaluation genuinely throw. Equivalent in spirit to the `deps.crashAt`
  // fault-injection seam already used the same way in
  // ../lib/onboarding-continuity.mjs, adapted for a hook that runs as its own
  // process rather than an imported function. Inert unless BOTH the exact env var
  // name AND the exact sentinel value are set; it can only route into the SAME
  // fail-closed/non-blocking dispatch a real fault would, never into an allow, so it
  // cannot be used to bypass the gate even if somehow set outside a test.
  if ((pCtx.procCtx?.env ?? process.env).PIPELINE_GUARD_PUSH_TEST_FAULT === "PUSHBOUND-1-inject") {
    throw new Error("PUSHBOUND-1 injected test fault");
  }

  // (a) verify evidence -- always checked once the push gate is active.
  pFailures.push(...checkEvidenceFreshness(VERIFY_EVIDENCE_DEFAULT_PATH));
  pFailures.push(...checkIndependentPublicationReview());

  // (b) security evidence -- only when a security gate is configured and not "off".
  // PUSHWARN-1: pushed into pSecFailures, NOT pFailures -- this bucket is dispatched
  // under gates.security.mode at the final dispatch below, independent of gates.push.mode.
  pSecGate = gateConfig(pCtx.loadedManifest, "security");
  if (pSecGate && pSecGate.mode !== "off") {
    pSecFailures.push(...checkSecurityEvidenceBinding());

    // (b.2) v2 policy-complete verdict -- additive, same trigger as (b), never replacing
    // its severity-based authority (CYB-2F; see this file's header "V2 POLICY-COMPLETE
    // VERDICT" paragraph and `checkSecurityCompleteness`'s own header comment in
    // ../lib/security-completeness-gate.mjs, CYB-2I-0). Reuses the single
    // `resolveSourceTree()` computation `checkSecurityEvidenceBinding()` above may already
    // have triggered (Finding 5) -- never a second independent `git rev-parse`.
    pSecFailures.push(
      ...checkSecurityCompleteness({
        ...pCtx.evDirPair, commit: pCtx.srcCommit, tree: resolveSourceTree(), withCodes: true,
        // The same reader decision as for the v1 record (answered once per process); a refusal keeps the exact-commit meaning.
        carryForward: (evidenceCommit) => carryDecisionFor("security", { commit: evidenceCommit }),
      }),
    );
  } else {
    // C20 G20-25 (PO decision 2026-11-07): a project calibrated critical with no security gate (absent or mode off) is refused at push
    // too, with the one command that configures the gate; any other calibration keeps the gate optional. Dispatched as a blocking
    // security failure below (no gate means no warn mode).
    const gateRefusal = securityGateNotConfiguredRefusal(pCtx.evDir, "this push");
    if (gateRefusal !== null) pSecFailures.push(gateRefusal);
  }

  // Methodological Agent Guard: Block push if there are uncommitted files in specs/, docs/, or backlog/
  const uncommittedCheck = spawnSync("git", ["status", "--porcelain", "--", "specs", "docs", "backlog"], { env: pCtx.procCtx?.env, encoding: "utf8", cwd: pCtx.evDir });
  if (uncommittedCheck.status === 0 && uncommittedCheck.stdout.trim().length > 0) {
    pFailures.push(
      "Uncommitted changes detected in specs/, docs/, or backlog/. Agents often forget to commit new files because 'git commit -a' ignores untracked files. Review your 'git status' and commit these files before pushing."
    );
  }

  // (b.1) self-application-only anonymous public range and dedicated authenticated
  // SSH-account evidence. The close ritual repeats this preflight immediately before
  // the actual network operation, then fetches the pushed ref from a fresh repository.
  pFailures.push(...checkAnonymousPublicPush(pCtx.pBind, pCtx.srcCommit, pCtx.procCtx));

  // (c) approval.
  if (pCtx.gate.approval === "standing-approved") {
    // auto-pass, no state needed at all.
  } else if (pCtx.relIncluded?.ok === true) {
    // PO tile 2026-11-10: the recorded release approval of exactly this commit is the human approval of this push; no second record is needed.
  } else {
    // "required", or the field absent entirely -- treated as the safer default (a push
    // gate that is active at all, with no explicit standing-approval, should not
    // silently skip the approval check).
    const stateRelPath = projectStateRelPath(pCtx.projDir);
    const statePath = join(pCtx.projDir, stateRelPath);
    let stateRaw;
    let stateExists = true;
    try {
      stateRaw = readFileSync(statePath, "utf8");
    } catch {
      stateExists = false;
    }
    if (!stateExists) {
      pFailures.push(`Push approval missing: ${stateRelPath} does not exist (never recorded via approve-push).`);
    } else {
      let state;
      try {
        state = JSON.parse(stateRaw);
      } catch (e) {
        pFailures.push(
          `Push approval state is malformed: ${stateRelPath} contains invalid JSON (${e.message}). ` +
          `Rewrite only via ${pCtx.scriptRefFn()}; publication remains blocked.`,
        );
      }
      // D206: read the approval through the private store (legacy tracked record as the fallback). ADR-0077 D2: the
      // record read is the one approved for this push's own remote and destination, not merely the newest.
      if (state !== undefined) state = withPushApprovalForDestination(state, pCtx.projDir, pCtx.pBind.remote, pCtx.pBind.destination);
      const approval = state?.pushApproval?.lastApproved;
      const forCommit = approval?.forCommit;
      // ADR-0055: read first (it was read below, unchanged) -- a waived push stays on the exact-commit rule.
      const pushWaiver = criticalProofWaiverFor(fallbackProjectDir(pCtx.procCtx), "push");
      // C70 X (T1 S2): a recorded approval that selects the accepted-candidate follow-up is decided by authorizeRecordedPush below (signature over A, then the closed predicate for the
      // pushed commit). The selector admits nothing by itself: where that call is not reached (a waived push, a gate other than "required") the exact-commit rule stands.
      const approvalRequired = pCtx.gate.approval !== "standing-approved";
      const followUpDeferred = approvalRequired && !pushWaiver.waived && isMergedFollowUpRecord(approval);
      if (!forCommit || (forCommit !== pCtx.srcCommit && !followUpDeferred)) {
        pFailures.push(
          `Push approval missing or stale: state.pushApproval.lastApproved.forCommit=${JSON.stringify(
            forCommit ?? null,
          )}, expected pushed source commit=${JSON.stringify(pCtx.srcCommit)}. Record: node ${pCtx.scriptRefFn()} approve-push --by <name> --remote <remote> --destination <full-ref>. NOTE: with gates.push.approval "required" this state record is NECESSARY BUT NOT SUFFICIENT -- the critical-proof check below is independent and also applies. A pushApproval in mutable state is never executable authority on its own.`,
        );
      } else if (approval?.remote !== pCtx.pBind.remote || approval?.destination !== pCtx.pBind.destination) {
        // PUSHBIND-1 (backlog: push-approval-general-mode-lane-does-not-bind-remote-or-destination,
        // 2026-08-18): this general-mode check used to test `forCommit` alone. The
        // stricter `authorizeRecordedPush` call below already binds remote/destination
        // for the non-waived lane, but a waived/chat approval (the fallthrough a few
        // lines down, once `pushWaiver.waived` is true and the record names it) never
        // reaches that call, so the SAME approved commit could authorize a push to a
        // DIFFERENT remote/destination than the one it was actually approved for.
        // `approve-push` always records `remote`/`destination` (chat mode included --
        // see pipeline-state.mjs's approve-push case), so this binding check is always
        // meaningful once `forCommit` itself already matches. Mirrors the identical
        // binding `attestedMainPublication`'s own chat fallback already performs for
        // `refs/heads/main` specifically (`approval?.remote === binding.remote &&
        // approval?.destination === binding.destination`), now enforced for every
        // destination, not only main.
        //
        // Operand text is deliberately NOT interpolated here, for the same SEC-01 reason
        // documented at the `authorizeRecordedPush` call below: `remote` is any positional
        // the command supplied, so it can be a credential-bearing URL that must not travel
        // into stderr/session transcript. The operator does not need the values echoed
        // back -- they are in the command and the approval record they already hold.
        pFailures.push(
          "Push approval is bound to a different remote or destination than this push: " +
          "state.pushApproval.lastApproved.remote/destination do not match this push's target. " +
          `Record a fresh approval bound to this exact remote and destination: node ${pCtx.scriptRefFn()} ` +
          "approve-push --by <name> --remote <remote> --destination <full-ref>.",
        );
      }
      // H-AC-12 dual-evaluation, wired in `lib/change-control.mjs`'s exact opt-in shape: this
      // block is reached ONLY when the recorded approval carries a `decisionReference` key at
      // all (`Object.hasOwn`, same test `evaluateChangeControlGate` uses for its optional
      // `pipelineAuthority.decisionReference`). Absent -- which is every approval any writer
      // produces today -- nothing here runs and check (c) stays byte-for-byte what it was.
      //   `legacyOk` is the pre-existing commit-bound record verdict computed immediately
      // above (`forCommit === pCtx.srcCommit`), NOT a hardcoded true: it can be false, so the
      // two readers can genuinely disagree in EITHER direction and both directions fail closed.
      //   The second reader resolves the canonical decision reference against what this guard
      // can independently observe about the push actually being attempted: its candidate commit
      // AND tree (the legacy record binds the commit only), and the repository fingerprint of
      // the governed session root. `fallbackProjectDir()`, never `pCtx.projDir` -- reading the
      // fingerprint from the PUSHED repository would let a nested target repository mint its own
      // anchor, the same T6-F1 root cause the ADR-0055 waiver below and the external-ledger
      // check already read from the session root for.
      //   Shape validation lives inside the shared primitive (`isDecisionReference`), which
      // resolves a malformed reference as "the second reader disagrees" instead of throwing:
      // an uncaught throw in this hook exits 1, which this hook's harness treats as ALLOW,
      // silently discarding every other accumulated failure (same reasoning as the
      // `discoverRepository` catch below). The compatibility owner and expiry are read off the
      // evaluation result and named in the operator-visible failure, per H-AC-12's second
      // sentence -- carried, not silently enforced as a cutover (see the primitive's header).
      if (approval !== null && typeof approval === "object" && Object.hasOwn(approval, "decisionReference")) {
        const evaluation = dualEvaluateDecisionReference({
          legacyOk: Boolean(forCommit) && forCommit === pCtx.srcCommit,
          reference: approval.decisionReference,
          resolveReference: (reference) => {
            const referenceTree = resolveSourceTree();
            if (referenceTree === null) return false; // candidate unresolvable -> cannot confirm
            let fingerprint;
            try {
              const repository = discoverRepository(fallbackProjectDir(pCtx.procCtx), { timeout: 5000 });
              fingerprint = derivePoGateRepositoryFingerprint({
                gitCommonDir: repository.commonDir,
                primaryRoot: repository.primaryRoot,
              });
            } catch {
              return false; // topology unresolved -> the second reader cannot confirm -> disagreement
            }
            return reference.candidate.commit === pCtx.srcCommit
              && reference.candidate.tree === referenceTree
              && reference.checkpoint.repositoryFingerprint === fingerprint;
          },
        });
        if (!evaluation.ok) {
          // Operand text is deliberately NOT interpolated (SEC-01, same as the attestation
          // failure below): only booleans and the compatibility metadata travel into the
          // transcript.
          pFailures.push(
            "Push approval decision reference disagrees with the recorded approval "
            + `(H-AC-12 dual-evaluation: legacy=${evaluation.legacyOk}, decision-reference=${evaluation.ledgerOk}; `
            + `compatibility owner "${evaluation.compat.owner}", expiry `
            + `${new Date(evaluation.compat.expiresAtEpochMs).toISOString()}). The canonical decision ID must `
            + "reference and validate THIS candidate commit, tree and repository before the push becomes "
            + `effective. Re-record it: node ${pCtx.scriptRefFn()} approve-push ... `
            + "--decision-reference <repo-relative-json>.",
          );
        }
      }
      // ADR-0055: the project may stand the private-key proof down for `push` with an
      // explicit, reasoned waiver. The human gate itself still applies — the approval
      // above must still be recorded and bound to THIS commit — but a waived project
      // does not additionally need the detached proof, and therefore does not need the
      // publication executor to carry the push. An unreadable policy answers "required".
      // Governed session root, not the pushed repository. The waiver decides whether the
      // detached proof is demanded at all, so reading it from the target would let the target
      // stand its own gate down -- a `.v2` push waiver or a committed `push_approval: chat` in
      // a nested repository would do it. Same root cause as the anchor (T6 F1); the fix
      // belongs in both places or in neither.
      const globalChatPush = isTrustedGlobalChatWaiver(pushWaiver, "push");
      if (approvalRequired && globalChatPush
        && !globalChatPushApprovalBound(approval, { commit: pCtx.srcCommit }, pCtx.pBind)) {
        pFailures.push(
          "Push approval is not chat-attributed-unattested for this exact commit, remote and destination ref.",
        );
      }
      if (approvalRequired && !pushWaiver.waived) {
        // ADR-0056 §6. This branch used to refuse EVERY agent-issued push and point at the
        // fixed publication executor. That was safe and unusable: publication is a release
        // path, and an ordinary feature branch needs to be pushable without one, so
        // `signature` mode meant "no session can ever push" rather than "a session can push
        // what the human signed".
        //
        // The permission is granted by verification, never by the record's word. See
        // ../lib/critical-action-authorization.mjs for why believing
        // `pushApproval.lastApproved` would have silently demoted `signature` to `chat`.
        // A policy failure keeps its own code so the operator sees which half is broken.
        const sourceTree = resolveSourceTree();
        const attested = sourceTree === null
          ? { authorized: false, code: "PUSH-PROOF-CANDIDATE-UNRESOLVED" }
          : authorizeRecordedPush({
            ...pCtx.authDirPair,
            state,
            candidate: { commit: pCtx.srcCommit, tree: sourceTree },
            remote: pCtx.pBind.remote,
            destination: pCtx.pBind.destination,
            now: new Date().toISOString(),
          });
        if (!attested.authorized) {
          const attestationDiagnostic = `${attestationFailureDiagnostic(attested.code, fallbackProjectDir(pCtx.procCtx))}${followUpRefusalSuffix(attested)}`;
          pFailures.push(
            pushWaiver.code === null
              // Operand text is deliberately NOT interpolated here. `remote` is any positional
            // the command supplied, so it can be a credential-bearing URL, and this message
            // travels into the session transcript and from there into persisted artifacts
            // (SEC-01). The file already redacts elsewhere for exactly this reason (PG17i);
            // that fixture cannot reach this line, so PG12s15 covers it. The operator does
            // not need the values echoed back -- they are in the command they just ran.
            ? `Push approval is not externally attested for this exact action (${attestationDiagnostic}). `
                + `Record one for this commit, remote and destination ref: node ${pCtx.scriptRefFn()} `
                + "approve-push --by <name> --remote <remote> --destination <full-ref> "
                + "--proof-request <path> --proof-authority <path> --proof <path>."
              : `Push approval critical proof is unavailable: project/critical-human-proof.json is ${pushWaiver.code}.`,
          );
        } else if (externalPushLedgerGate(fallbackProjectDir(pCtx.procCtx)) !== "off") {
          // PHX-2 additive external ledger (opt-in, see design doc §2/§5). AND-ed onto the
          // base signature attestation above -- evaluated only once `attested.authorized` is
          // already true, since there is nothing to consume-check if the base proof did not
          // verify. `fallbackProjectDir()` (not `pCtx.loadedManifest`, and NOT `pCtx.projDir` -- WP5-phx2-
          // rework-1, F5) is passed deliberately: `pCtx.loadedManifest` here is project/pipeline.yaml's
          // already-loaded content (nested `gates.push.approval` shape), a different file from
          // `pipeline.user.yaml`'s flat `gates.push_external_ledger` this gate actually lives
          // in -- passing `pCtx.loadedManifest` would silently never find the key. `pCtx.projDir` is the
          // PUSHED repository, not the governed session root -- exactly the same distinction
          // the ADR-0056 waiver check above (`pushWaiver`) already reads from
          // `fallbackProjectDir()`, not `pCtx.projDir`, for: reading it from the pushed
          // repository would let a pushed repository's own committed
          // `gates.push_external_ledger: "off"` stand this gate down for a session whose own
          // root has it required. Same root cause as the anchor (T6 F1) and the waiver above;
          // the fix belongs in both places or in neither.
          let repository = null;
          try {
            repository = discoverRepository(fallbackProjectDir(pCtx.procCtx), { timeout: 5000 });
          } catch {
            // discoverRepository throws on >=7 paths (missing/symlinked start path, git spawn
            // failure/non-zero exit incl. WT-GIT-SPAWN, submodule/`--separate-git-dir` common-dir
            // shape, missing primary root -- worktree-lifecycle.mjs). This file has no ambient
            // try/catch around this integration point, and per hooks.json's own exit-code
            // contract (0 allow, 2 block, 1 allow+warn), an UNCAUGHT throw here exits the
            // process at 1 -- which this hook's own harness treats as ALLOW, silently
            // discarding every other already-accumulated failure in `pFailures`. This catch is
            // the fail-closed disposition that replaces that uncaught-throw path.
            pFailures.push(
              "External push ledger repository topology could not be resolved "
              + "(PUSH-EXTERNAL-LEDGER-TOPOLOGY-UNRESOLVED). Push refused -- this is a fail-closed "
              + "disposition, never a silent pass-through and never an uncaught throw.",
            );
          }
          if (repository !== null) {
            const ledgerCheck = checkExternalPushLedgerConsumption({
              repositoryFingerprint: derivePoGateRepositoryFingerprint({
                gitCommonDir: repository.commonDir,
                primaryRoot: repository.primaryRoot,
              }),
              proofSha256: state.pushApproval.lastApproved.criticalProof.proofSha256,
              candidate: { commit: pCtx.srcCommit, tree: sourceTree },
            });
            if (!ledgerCheck.ok) {
              pFailures.push(
                `External push ledger consumption is ${ledgerCheck.code}. `
                + "If no approval is recorded for this candidate yet, record one with: "
                + `node ${pCtx.scriptRefFn()} approve-push ... . `
                + "If an approval is already recorded and only the ledger lacks its proof (a half-written state), "
                + "the proof is spent: approve-push with the same proof is refused (CRITICAL-PROOF-REPLAY) and a retry cannot complete it. "
                + "Recovery is a fresh signing ceremony for this candidate "
                + "(node plugins/pipeline-core/scripts/po-human-approval.mjs authorize-critical ..., docs/push-release-flow.md Layers 2+3), "
                + `then node ${pCtx.scriptRefFn()} approve-push with the new proof.`,
              );
            }
          }
        }
      } else if (approvalRequired && approval?.criticalProofWaiver?.kind !== "push") {
        // Waived by policy, but the recorded approval does not say so: it was recorded
        // under a different policy than the one in force now. Re-approve deliberately.
        pFailures.push(
          "Push approval predates the current critical-proof waiver; re-record it with " +
          `node ${pCtx.scriptRefFn()} approve-push so the record states what backed it.`,
        );
      }
    }
  }

} catch (faultError) {
  // The evaluation above faulted before producing a `pFailures` verdict at all. Map
  // it through the SAME mode dispatch the normal collected-findings path below uses
  // -- "warn" keeps its documented non-blocking semantics unchanged (AC4); anything
  // else (mode "blocking", or any future unrecognized non-"off" value -- the same
  // "errs safe" rule the pre-existing dispatch already applies) fails CLOSED. The
  // diagnostic never swallows the fault silently, and never carries the raw message
  // or stack (SEC-01) -- see `sanitizedFaultDiagnostic` above for why.
  const detail = sanitizedFaultDiagnostic(faultError);
  if (pCtx.gate.mode === "warn") {
    pCtx.emitFn(1, [
      `[guard-push] WARN: the Push-Gate evaluation faulted unexpectedly (${detail}).`,
      `Mode "warn" keeps this non-blocking; please investigate and re-run once fixed.`,
    ]);
  }
  pCtx.emitFn(2, [
    `BLOCKED (guard-push, plugin pipeline-core): the Push-Gate evaluation faulted unexpectedly (${detail}).`,
    `This authority-bearing gate fails closed on an unanticipated fault -- the push is blocked until the underlying issue is fixed.`,
  ]);
}
  return { failures: pFailures, securityFailures: pSecFailures, securityGate: pSecGate };
}
