// SPDX-License-Identifier: SUL-1.0
// Guard module "guard-push-part-2" (layer 1), split out of guard-push.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { loadDeployPolicy } from "../lib/manifest.mjs";
import { authorizeRecordedDeploy } from "../lib/critical-action-authorization.mjs";
import { USER_SOURCE_PATH, criticalProofWaiverFor, readCriticalHumanProofPolicy } from "../lib/critical-human-proof-policy.mjs";
import { RELEASE_TAG_REF } from "../lib/published-tag-push.mjs";
import { stripQuotedSegments, normalizeGlobalGitOptions, tokenizeArgv } from "../lib/git-cmd.mjs";
import { LEGACY_STATE, NEUTRAL_STATE } from "../lib/project-authority.mjs";
import { planOrphanScratchRetirement } from "../lib/session-cleanup-recovery.mjs";
import { HEAD_REF_PREFIX, TAG_REF_PREFIX, WHY_NESTED_POSIX_SHELL_RE, WHY_NESTED_WINDOWS_SHELL_RE, attestationFailureDiagnostic, bareArtifactName, dualExpansion, fallbackProjectDir, hasGlobalChatAttribution, isTagPattern, isTrustedGlobalChatWaiver, manifestFindingText, matchAdapters, projectManifestRelPath, projectStateRelPath, resolveSourceCommit } from "./guard-push-part-1.mjs";

/**
 * Collects `release.adapters.<name>.trigger.refs` pattern arrays. Returns
 * `{ byAdapter: Map<adapterName, string[]>, uncertain }` -- `uncertain` is set when an
 * adapter DECLARES a `trigger` object whose `refs` cannot be read as a clean string
 * array (a corrupted trigger-pattern shape must fail TOWARD the gate, never be silently
 * read as "no patterns"). An adapter that declares NO `trigger` at all (e.g. a `local`
 * executor) contributes zero patterns WITHOUT setting `uncertain` -- that is a normal,
 * valid state, not corruption.
 */
export function collectTriggerPatterns(release) {
  const byAdapter = new Map();
  let uncertain = false;
  const adapters = release?.adapters;
  if (!adapters || typeof adapters !== "object" || Array.isArray(adapters)) return { byAdapter, uncertain };
  for (const [name, adapter] of Object.entries(adapters)) {
    if (!adapter || typeof adapter !== "object") continue;
    if (adapter.trigger === undefined) continue; // no trigger declared at all -- valid, not uncertain.
    const trigger = adapter.trigger;
    const refs = trigger && typeof trigger === "object" ? trigger.refs : undefined;
    if (!Array.isArray(refs) || refs.some((r) => typeof r !== "string")) {
      uncertain = true;
      continue;
    }
    byAdapter.set(name, refs);
  }
  return { byAdapter, uncertain };
}

/** Environment names whose `release.environments.<env>.adapter` names `adapterName` AND carry `promotion: human-gate`. */
function humanGatedEnvsForAdapter(release, adapterName) {
  const envs = release?.environments;
  const result = [];
  if (!envs || typeof envs !== "object" || Array.isArray(envs)) return result;
  for (const [envName, env] of Object.entries(envs)) {
    if (!env || typeof env !== "object") continue;
    if (env.adapter === adapterName && env.promotion === "human-gate") result.push(envName);
  }
  return result;
}

/** Parses ONE refspec token (after `push`, options already skipped) into `{raw, dst, isDelete, unparseable}`. */
function parseRefspec(raw, isDelete) {
  // A leading `+` is refspec force-push syntax (`+refspec`), never part of a ref name --
  // strip it so a force-tag-push (`git push origin +v1.0.0` / `+refs/tags/v1.0.0`) is
  // trigger-classified AND artifact-matched exactly like its non-force form. guard-git
  // blocks every `+refspec` first, so this is defense-in-depth, not a live bypass.
  const ref = raw.startsWith("+") ? raw.slice(1) : raw;
  if (ref === "") return { raw, unparseable: true };
  const colonIdx = ref.indexOf(":");
  let dst;
  if (colonIdx === -1) {
    dst = ref; // bare name
  } else {
    dst = ref.slice(colonIdx + 1);
    if (dst === "") return { raw, unparseable: true }; // e.g. a delete-shorthand src-only form -- ambiguous, conservative
  }
  return { raw, dst, isDelete: Boolean(isDelete), unparseable: false };
}

/**
 * Parses the argv tokens of ONE isolated `git push …` segment (via `tokenizeArgv`) into
 * `{ candidates, tagsFlag, unparseableRefspec }`. Options are skipped by simple
 * `-`-prefix filtering (no deep per-flag-arity modeling) except the two option FORMS the
 * matching rules explicitly name: `--tags`/`--follow-tags` (tags-trigger flag) and
 * `--delete`/`-d` (excludes every candidate in this invocation from being a deploy
 * trigger -- protected-ref deletion stays guard-git territory).
 */
function parsePushSegmentTokens(tokens) {
  const pushIdx = tokens.findIndex((t) => t.toLowerCase() === "push");
  if (pushIdx === -1) return { candidates: [], tagsFlag: false, unparseableRefspec: true };

  const after = tokens.slice(pushIdx + 1);
  let tagsFlag = false;
  let deleteFlag = false;
  const positionals = [];
  for (const t of after) {
    const lower = t.toLowerCase();
    if (lower === "--tags" || lower === "--follow-tags") {
      tagsFlag = true;
      continue;
    }
    if (lower === "--delete" || lower === "-d") {
      deleteFlag = true;
      continue;
    }
    if (t.startsWith("-")) continue; // any other option token -- skipped ("options skipped")
    positionals.push(t);
  }

  if (positionals.length === 0) {
    return { candidates: [], tagsFlag, unparseableRefspec: false }; // bare push, or remote-only-no-refspec
  }
  const [, ...refspecs] = positionals; // positionals[0] = remote, unused beyond this point
  const candidates = refspecs.map((raw) => parseRefspec(raw, deleteFlag));
  const unparseableRefspec = candidates.some((c) => c.unparseable);
  return { candidates, tagsFlag, unparseableRefspec };
}

/** Splits `rawCmd` into rough shell segments and returns the ONE containing a `git push` (caller isolates the segment; `null` = zero or multiple matches -- multi-push chain). */
function isolatePushSegment(rawCmd) {
  const roughSegments = rawCmd.split(/&&|\|\||;|\|/);
  const pushSegments = roughSegments.filter((seg) => {
    const segNorm = normalizeGlobalGitOptions(stripQuotedSegments(seg).toLowerCase());
    return /\bgit\s+push\b/.test(segNorm);
  });
  return pushSegments.length === 1 ? pushSegments[0] : null;
}

/**
 * Reads `.claude/pipeline-state.json` and checks each `required` tuple
 * `{bareArtifact, environment, display}` against `state.deployApprovals`: a match needs
 * `forArtifact === bareArtifact && forEnvironment === environment` AND no `usedAt` mark.
 * Returns the list of human-readable failure lines (empty = all satisfied). A
 * malformed/unreadable state file WARNs (exit 1) immediately -- same "never
 * silent-block, never silent-pass" convention the existing approval check (c) already
 * uses for this same file elsewhere in this hook.
 */
/** The pushed candidate, resolved without the module-level bindings (see the call site). */
function deployCandidate(pBind, procCtx) {
  const commit = resolveSourceCommit(pBind, procCtx);
  if (commit === null) return null;
  const tree = spawnSync("git", ["-C", pBind.projectDir, "rev-parse", `${commit}^{tree}`], { env: procCtx?.env, encoding: "utf8", timeout: 5000 });
  return tree.status === 0 && /^[0-9a-f]{40,64}$/i.test(tree.stdout?.trim() ?? "")
    ? { commit, tree: tree.stdout.trim() }
    : null;
}

function checkDeployApprovals(required, dCtx) {
  const path = join(dCtx.projDir, projectStateRelPath(dCtx.projDir));
  const scriptRefLocal = dCtx.scriptRefFn;
  let raw = null;
  try {
    raw = readFileSync(path, "utf8");
  } catch {
    // absent -- treated as "no approvals recorded at all" below, not malformed.
  }
  let deployApprovals = [];
  // Hoisted out of the block below: the attestation check further down needs the whole
  // state object, not just its `deployApprovals` array, because the signed intent binds
  // the plan/spec authority that lives elsewhere in the same file.
  let parsed = null;
  if (raw !== null) {
    try {
      parsed = JSON.parse(raw);
    } catch (e) {
      dCtx.emitFn(1, [
        `[guard-push] WARN: ${path} contains invalid JSON (${e.message}).`,
        `Deploy-approval check is being skipped (fail-open on a broken state file) -- please fix ` +
          `(rewrite only via ${scriptRefLocal()}, never by hand).`,
      ]);
    }
    if (parsed && typeof parsed === "object" && parsed.deployApprovals !== undefined) {
      if (!Array.isArray(parsed.deployApprovals)) {
        dCtx.emitFn(1, [
          `[guard-push] WARN: ${path} state.deployApprovals is not an array.`,
          `Deploy-approval check is being skipped (fail-open on a broken state file) -- please fix ` +
            `(rewrite only via ${scriptRefLocal()}, never by hand).`,
        ]);
      }
      deployApprovals = parsed.deployApprovals;
    }
  }
  // ADR-0056 §6, release half. The tuple match below is what this check has always been:
  // a recorded approval naming this artifact and environment, not yet consumed. What it
  // never did was look at `criticalProof` at all — so where the project demands a detached
  // proof for `deploy`, the strongest thing the release path could say about an approval
  // was that somebody had written one down. That is now the weaker of two conditions.
  //
  // Fails closed on an unreadable policy, unlike the state handling above. The two answer
  // different questions: a broken state file is a local accident and warns, while a policy
  // that cannot be read is a gate whose strength is unknown, and ADR-0055 already settles
  // that case as "required".
  // Read from the governed session root for the same reason the anchor is: a policy taken
  // from the pushed repository lets that repository decide whether it needs a proof, and a
  // nested one could simply omit `deploy` from requiredKinds. Not part of the T6 finding —
  // found while fixing it, and fixed here rather than left as the next report's F1.
  const waiver = criticalProofWaiverFor(fallbackProjectDir(dCtx.procCtx), "deploy");
  const globalChat = isTrustedGlobalChatWaiver(waiver, "deploy");
  let proofDemanded = false;
  if (!globalChat) {
    const policy = readCriticalHumanProofPolicy(fallbackProjectDir(dCtx.procCtx));
    if (!policy.ok) {
      return [`Deploy approval policy cannot be read (${policy.code}); a gate of unknown strength is treated as demanding proof.`];
    }
    proofDemanded = policy.requiredKinds.has("deploy") && !policy.waivers.has("deploy");
  }
  // Resolved locally rather than through the module-level `sourceCommit`/`resolveSourceTree`
  // pair: this function runs from the deploy branch, which executes BEFORE either of those
  // bindings is initialized. Reaching for them here would be a temporal-dead-zone throw on
  // every deploy-triggering push, i.e. a crash rather than a decision.
  const candidate = proofDemanded ? deployCandidate(dCtx.pBind, dCtx.procCtx) : null;
  const now = new Date().toISOString();

  const reasons = [];
  for (const req of required) {
    const match = deployApprovals.find(
      (a) => a && a.forArtifact === req.bareArtifact && a.forEnvironment === req.environment && !a.usedAt,
    );
    if (!match) {
      reasons.push(
        `Environment '${req.environment}': no unused deployApproval for artifact '${req.display}' -- record it: ` +
          `node ${scriptRefLocal()} approve-deploy --env ${req.environment} --artifact <tag-or-sha> --by <name>.`,
      );
      continue;
    }
    if (globalChat) {
      if (!hasGlobalChatAttribution(match, "deploy")
        || match?.criticalProofWaiver?.kind !== "deploy"
        || match.criticalProofWaiver?.mode !== "chat-attributed-unattested"
        || match.criticalProofWaiver?.source !== USER_SOURCE_PATH) {
        reasons.push(
          `Environment '${req.environment}': the deployApproval for artifact '${req.display}' lacks the required chat-attributed-unattested record for this global chat configuration.`,
        );
      }
      continue;
    }
    if (!proofDemanded) continue;
    const attested = candidate === null || parsed === null
      ? { authorized: false, code: "DEPLOY-PROOF-CANDIDATE-UNRESOLVED" }
      : authorizeRecordedDeploy({
        ...dCtx.deployDirPair,
        state: parsed,
        candidate,
        artifact: req.bareArtifact,
        environment: req.environment,
        now,
      });
    if (!attested.authorized) {
      const attestationDiagnostic = attestationFailureDiagnostic(attested.code, fallbackProjectDir(dCtx.procCtx));
      reasons.push(
        `Environment '${req.environment}': the deployApproval for artifact '${req.display}' is not externally attested ` +
          `for this exact candidate (${attestationDiagnostic}). Re-record it with --proof-request/--proof-authority/--proof.`,
      );
    }
  }
  return reasons;
}

/**
 * The deploy branch entry point. Called ONLY when `release` is a present, well-shaped
 * object. May call `dCtx.emitFn(2, …)` directly (never returns in that case); otherwise returns
 * `{ invalidityNote }`: non-null ONLY for fail-matrix case B (semantic-invalid
 * manifest, release present, push NOT deploy-triggering): the caller prepends this note
 * to whatever message the pre-existing checks (a)/(b)/(c) end up emitting, never
 * mode-gates or exits here itself ("fall through" case).
 */
export function runDeployBranch(release, mRes, rawCmdText, dCtx) {
  const segment = isolatePushSegment(rawCmdText);
  if (segment === null) {
    dCtx.emitFn(2, [
      `BLOCKED (guard-push deploy branch, plugin pipeline-core): the push command cannot be split unambiguously ` +
        `into exactly ONE git-push segment in a release-declaring repo (release section present) (zero or more ` +
        `than one occurrence) -- conservatively blocked (fail-toward-the-gate).`,
      `Please use exactly one \`git push\` per command invocation (no second push chained via &&/;/|).`,
    ]);
  }

  const tokens = tokenizeArgv(segment);
  const parsed = parsePushSegmentTokens(tokens);
  if (parsed.unparseableRefspec) {
    dCtx.emitFn(2, [
      `BLOCKED (guard-push deploy branch, plugin pipeline-core): the refspec in the push command cannot be ` +
        `evaluated deterministically in a release-declaring repo -- conservatively blocked (fail-toward-the-gate). ` +
        `Please name the source/destination ref explicitly and unambiguously.`,
    ]);
  }

  const { byAdapter, uncertain } = collectTriggerPatterns(release);
  const allPatterns = [...byAdapter.values()].flat();
  const hasBranchPattern = allPatterns.some((p) => !isTagPattern(p));
  const hasTagPattern = allPatterns.some(isTagPattern);

  if (parsed.candidates.length === 0 && !parsed.tagsFlag) {
    // Bare push, or remote given but no explicit refspec -- zero candidates.
    if (hasBranchPattern) {
      dCtx.emitFn(2, [
        `BLOCKED (guard-push deploy branch, plugin pipeline-core): \`git push\` without an explicit remote/ref in ` +
          `a repo with a branch-shaped deploy trigger -- conservatively blocked.`,
        `Please name the remote and ref explicitly (e.g. \`git push origin <ref>\`).`,
      ]);
    }
    // else: tag-only trigger patterns (or none at all) -- a bare push never pushes tags, ALLOWED, not a trigger.
  }

  let isDeployTriggering = false;
  const requiredApprovals = []; // { bareArtifact, environment, display }

  if (parsed.tagsFlag && hasTagPattern) {
    for (const [name, patterns] of byAdapter) {
      if (!patterns.some(isTagPattern)) continue;
      isDeployTriggering = true;
      for (const env of humanGatedEnvsForAdapter(release, name)) {
        // No single named artifact for a bulk `--tags` push -- `bareArtifact: null` can
        // never match a stored deployApproval (the CLI refuses a blank/null --artifact),
        // so this always fails the approval check for a human-gated env: a deliberate,
        // conservative reading of an otherwise-unaddressed combination.
        requiredApprovals.push({ bareArtifact: null, environment: env, display: "--tags (all tags)" });
      }
    }
  }

  for (const c of parsed.candidates) {
    if (c.isDelete) continue; // --delete forms are NOT deploy triggers.
    const expansions =
      c.dst.startsWith(TAG_REF_PREFIX) || c.dst.startsWith(HEAD_REF_PREFIX) ? [c.dst] : dualExpansion(c.dst);
    const matchedAdapters = matchAdapters(expansions, byAdapter);
    if (matchedAdapters.length === 0) continue;
    isDeployTriggering = true;
    const bareArtifact = bareArtifactName(c.dst);
    for (const name of matchedAdapters) {
      for (const env of humanGatedEnvsForAdapter(release, name)) {
        requiredApprovals.push({ bareArtifact, environment: env, display: bareArtifact });
      }
    }
  }

  if (uncertain) isDeployTriggering = true; // corrupted trigger-pattern data -- fail toward the gate.

  if (mRes.status === "invalid") {
    if (isDeployTriggering) {
      // Case A: unconditional block -- no mode qualifier, no deployApproval carve-out
      // (an approval binds a config whose validity cannot be established).
      const reason = manifestFindingText(mRes.errors?.[0]);
      dCtx.emitFn(2, [
        `BLOCKED (guard-push deploy branch, plugin pipeline-core): ${projectManifestRelPath(dCtx.projDir)} is semantically invalid ` +
          `(${reason}) AND this push is deploy-triggering (release section present) -- unconditional block, no ` +
          `mode exception.`,
        `Finding(s) (${mRes.errors?.length ?? 0}):`,
        ...(mRes.errors ?? []).map((e, i) => `  ${i + 1}. ${manifestFindingText(e)}`),
        `Fix: correct the manifest, or (in mandate mode) record a valid docs/risks.md deviation.`,
      ]);
    }
    // Case B: NOT deploy-triggering -- fall through to the normal push-gate checks; the
    // caller prepends this note to whatever message those checks end up emitting.
    const reason = manifestFindingText(mRes.errors?.[0]);
    return {
      invalidityNote:
        `[guard-push] WARN: ${projectManifestRelPath(dCtx.projDir)} is semantically invalid (${reason}) -- release section ` +
        `present, the push-gate check still runs normally instead of fail-opening.`,
    };
  }

  // mRes.status === "ok" -- the normal path.
  if (isDeployTriggering) {
    // A declared-but-malformed central policy fail-closes deploy-triggering pushes
    // unconditionally, with no mode inspection (loadDeployPolicy discards the parsed
    // object on failure, so `mode` is unrecoverable anyway).
    const policyResult = loadDeployPolicy(dCtx.projDir, mRes.manifest);
    if (policyResult.status === "malformed") {
      dCtx.emitFn(2, [
        `BLOCKED (guard-push deploy branch, plugin pipeline-core): the central deploy policy is declared but ` +
          `unreadable/invalid (${policyResult.detail}) -- deploy-triggering push fail-closed blocked, ` +
          `unconditional (no mode carve-out).`,
        `Fix: repair deploy-policy.yaml (path: governance.policies_path from the manifest).`,
      ]);
    }
    // The deployApproval check -- evaluated EVEN under gates.push.approval ===
    // "standing-approved" (the standing push approval never covers a deploy trigger;
    // this branch never even reads gates.push, so the carve-out is automatic).
    if (requiredApprovals.length > 0) {
      const deployFails = checkDeployApprovals(requiredApprovals, dCtx);
      if (deployFails.length > 0) {
        dCtx.emitFn(2, [
          `BLOCKED (guard-push deploy branch, plugin pipeline-core): the push touches a deploy-triggering ref to ` +
            `a human-gated environment without a matching unused deployApproval (${deployFails.length} finding(s)):`,
          ...deployFails.map((f, i) => `  ${i + 1}. ${f}`),
        ]);
      }
    }
  }

  return { invalidityNote: null };
}

// ---- ADR-0078 D5: a release tag must be reachable from origin/main ------------------
//
// Deliberately UNCONDITIONAL -- evaluated for every recognized push regardless of
// manifest/push-gate configuration, exactly like the main-publication-boundary check
// above, and BEFORE the manifest-absent opt-in exit just below. `stable` (`ruleset-
// freshness.mjs`) selects the highest final release tag in the whole repository with no
// ancestry check of its own (that is D5's own reasoning for NOT adding one to the
// resolver); this is the write-time half that makes that read-time trust legitimate. The
// objects a release-tag push touches are already local, so this never costs a network
// round trip.
//
// Mirrors ruleset-freshness.mjs's `validTag` grammar exactly (same numeric definition --
// no leading zeros) so this hook and the channel resolver never drift into two different
// definitions of "release tag". The grammar now lives in lib/published-tag-push.mjs (imported above), because the N27a
// published-tag pass must read the SAME definition: one rule for "a release tag is never relaxed", not two.

/**
 * The tag ref this push writes, or null when it is not a tag push: an explicit refs/tags/ destination, or a bare name that
 * git's own DWIM resolves to an existing local tag before any branch (refs/tags/<name> BEFORE refs/heads/<name>).
 * Shared by the release-tag ancestry check and the N27a published-tag pass so both agree on what a tag push is.
 */
export function resolvePushedTagRef(binding, procCtx) {
  if (!binding.ok) return null;
  const { dst } = parseRefspec(binding.refspec, false);
  if (!dst) return null;
  if (dst.startsWith(TAG_REF_PREFIX)) return dst;
  if (dst.startsWith(HEAD_REF_PREFIX)) return null; // explicit branch destination -- never a tag (AC-4).
  const localTag = spawnSync(
    "git", ["-C", binding.projectDir, "show-ref", "--verify", "--quiet", `${TAG_REF_PREFIX}${dst}`],
    { env: procCtx?.env, timeout: 5000 },
  );
  return localTag.status === 0 ? `${TAG_REF_PREFIX}${dst}` : null; // no local tag by this name -- not a tag push here.
}

/**
 * `binding` is the module-level `pushBinding` (single, unambiguous remote+refspec).
 * `releaseSection` is `manifestResult.manifest?.release` (possibly `undefined`/`null` --
 * manifest absent, or absent/malformed release section; both mean "no adapters declared,
 * nothing to defer to"). A multi-refspec push, a bulk `--tags` push, and a `--delete`
 * push are all OUT OF SCOPE here for the same reason: `parsePushBinding` already refuses
 * to set `binding.ok` for any of them (an option outside its narrow safe-flag allowlist,
 * or more than one positional), so they fall through unaffected -- AC-4's branch/delete/
 * non-release-tag "nothing else changes" is therefore automatic rather than something
 * this function has to special-case.
 */
export function checkReleaseTagAncestry(binding, relSec, dCtx) {
  const procCtx = dCtx?.procCtx;
  // Bare name: git's own ref DWIM lookup for an unqualified push source checks refs/tags/<name> BEFORE
  // refs/heads/<name> (resolveImplicitPushDestination's own docstring above records this precedence) --
  // resolvePushedTagRef mirrors it instead of assuming branch.
  const tagRef = resolvePushedTagRef(binding, procCtx);
  if (tagRef === null) return;
  if (!RELEASE_TAG_REF.test(tagRef)) return; // AC-4: a non-release tag is unaffected.

  // Defer entirely to the pre-existing deploy-trigger / deployApproval mechanism when
  // this exact push ALSO matches a declared release adapter's trigger pattern: "who may
  // push this artifact to which environment" is that mechanism's own, independently
  // tested question, not this one, and D5 does not reach into it -- it only fills the gap
  // that mechanism leaves for the plain channel-tag case (no adapter cares about this ref
  // at all). This repo's own manifest (project/pipeline.yaml) declares no `release`
  // section, so this carve-out never applies to the actual self-application case D5
  // exists for; it only ever matters for a project that separately runs both mechanisms
  // over the same ref name.
  if (relSec) {
    const { byAdapter } = collectTriggerPatterns(relSec);
    if (matchAdapters([tagRef], byAdapter).length > 0) return;
  }

  // Peels an annotated tag object down to the commit it targets (AC-4) via the exact same
  // helper the ordinary source-commit check further below reuses, so there is only ONE
  // peeling rule in this file rather than two that could drift apart.
  const tagCommit = resolveSourceCommit(binding, procCtx);
  if (!tagCommit) {
    dCtx.emitFn(2, [
      `BLOCKED (guard-push release-tag ancestry, plugin pipeline-core): release tag '${tagRef}' does not resolve ` +
        `to a commit locally, so its reachability from refs/remotes/origin/main (ADR-0078 D5) cannot be verified.`,
      "A release-tag push whose own target cannot be established locally must never be waved through as if it had been checked.",
      "Fix: confirm the tag/commit exists locally (run `git fetch origin main` first if it was only ever seen on the remote), then retry.",
    ]);
  }

  const originMain = spawnSync(
    "git", ["-C", binding.projectDir, "show-ref", "--verify", "--quiet", "refs/remotes/origin/main"],
    { env: procCtx?.env, timeout: 5000 },
  );
  if (originMain.status !== 0) {
    // AC-2 (ADR-0078 D5 correction, NVA-B-TAGFIX -- replaces the earlier fail-closed
    // refusal that used to live here). Absence of refs/remotes/origin/main is genuinely
    // AMBIGUOUS and this guard cannot tell the two readings apart: it can mean main is
    // not the published line in THIS repository (D5 does not govern here, nothing to
    // check), OR it can mean main IS the published line but this checkout has simply
    // never fetched it -- a `git clone --single-branch --branch <feature>` or a shallow
    // clone of a repository where main IS the published line reaches the identical local
    // state. This hook ships in plugins/pipeline-core/ to every consumer project, and a
    // guard must not impose one repository's branch topology on another -- failing closed
    // made a legitimate release-tag push permanently impossible, with no working remedy,
    // in any repository whose remote has no main branch at all, so that trade-off stands.
    // What changed (NVA-B-TAGNOTICE, rework of a `major` review finding): this used to be
    // a bare `return`, so an operator in the second (ambiguous, silently-skipped) reading
    // had no way to learn the check never ran at all. ADR-0078 D5 states this local check
    // is the only ancestry enforcement that exists, so a silent skip of it is worse than a
    // visible one -- warn (non-blocking, AC-2) instead of either refusing or staying silent.
    // NVA-B-TAGNOTICE2 (rework): the NOTICE above used `emit(1, ...)`, and `emit`'s last
    // statement is `process.exit(code)` -- so making the skip audible also, as an
    // unintended side effect, TERMINATED the whole hook right here, before the manifest-
    // absent exit, the push-gate resolution, `pushBinding.ok`, and the approval gate ever
    // ran. On a repo running `gates.push_approval: signature`, that let a release-tag push
    // through with the approval gate skipped entirely -- worse than the silent-skip defect
    // this was meant to fix. The fix that shipped instead: write directly to stderr (same
    // shape `emit` uses, minus the exit) and `return` from THIS function only, so the
    // caller (the unconditional call site above the manifest-absent exit) keeps running
    // every check that follows it.
    //
    // NVA-B-TAGNOTICE3 (rework): a direct stderr write only reaches the OPERATOR when
    // something downstream also exits non-zero and its own `emit()` call happens to share
    // the same stderr stream -- hooks.json's exit-code contract assigns stderr NO reader
    // at exit 0 ("0 allow", no "stderr to ..." clause, unlike 1 or 2). The ordinary case
    // this notice exists for is exactly the opposite: nothing else is wrong, and the hook
    // reaches one of its own plain `process.exit(0)` terminal allows further down, which
    // discarded the bytes this write had already produced. Defer instead: stash the text
    // in the module-level `releaseTagAncestryNotice` (declared next to `emit`) and `return`
    // with no exit, exactly as before -- the caller keeps running every check that follows
    // it, unchanged. Every terminal allow reachable from here now goes through `allowExit()`
    // instead of a bare `process.exit(0)`, which emits this notice at WARN (exit 1, still an
    // allow) instead of silently dropping it; every terminal block/warn already routes
    // through `emit()`, which now prepends this notice ahead of its own message instead of
    // losing it to whichever write happens to run first (AC-3).
    dCtx.setAncestryNotice([
      `[guard-push] NOTICE: the release-tag ancestry check was skipped for '${tagRef}' -- ` +
        "refs/remotes/origin/main is not present locally, so ADR-0078 D5's reachability check " +
        "did not run for this push.",
      "This can mean main is not this repository's published line (nothing to check here), or " +
        "it can mean this checkout has simply never fetched it -- the guard cannot tell these " +
        "two readings apart.",
      "If main is this repository's published line, run `git fetch origin main` to make the " +
        "ancestry check active.",
    ].filter(Boolean).join("\n"));
    // Also skips the merge-base ancestry test just below: it cannot run meaningfully
    // without refs/remotes/origin/main, and falling through to it would hit the "any other
    // exit status" fail-closed branch further down and BLOCK a push this same comment block
    // just explained must not be refused (AC-2).
    return;
  }

  const ancestry = spawnSync(
    "git", ["-C", binding.projectDir, "merge-base", "--is-ancestor", tagCommit, "refs/remotes/origin/main"],
    { env: procCtx?.env, timeout: 5000 },
  );
  if (ancestry.status === 0) return; // reachable from main -- ALLOWED, unchanged behaviour.

  if (ancestry.status === 1) {
    dCtx.emitFn(2, [
      `BLOCKED (guard-push release-tag ancestry, plugin pipeline-core): release tag '${tagRef}' targets commit ` +
        `${tagCommit}, which is not reachable from refs/remotes/origin/main.`,
      "Under ADR-0078 D5, main is the only published channel and a release tag must sit on it -- otherwise " +
        "`stable` would select a commit that was never actually released.",
      "Fix: cut the tag from a commit that is already on main (land/merge it there first), then retag.",
    ]);
  }

  // Any other exit status -- the ancestry command itself failed to run cleanly (e.g. a
  // corrupted object). AC-3: the same fail-closed treatment as a missing origin/main,
  // never a silent pass.
  dCtx.emitFn(2, [
    `BLOCKED (guard-push release-tag ancestry, plugin pipeline-core): the reachability check for release tag ` +
      `'${tagRef}' (commit ${tagCommit}) against refs/remotes/origin/main failed to run (ADR-0078 D5).`,
    "Fix: run `git fetch origin main` and retry.",
  ]);
}

// TR-C-F2 (TR-C Critic F3; Ruling 159): the Why line below explains a refusal that a marker caused, so it is keyed by marker
// PRESENCE in the command, never by the reason string: a marker-caused refusal keeps it whichever reason fires first (a `git grep`
// with a parenthesis is refused with a global-option reason), and a refusal with no marker in the command (a push option, a
// refspec count) does not carry it. Only the markers the Why line itself names are tested: ( ) { $ backtick, and a nested shell
// with -c. The two nested-shell patterns are copied byte for byte from `lib/git-cmd.mjs` (NESTED_POSIX_SHELL_RE and
// NESTED_WINDOWS_SHELL_RE, where the full marker rule lives and `hasFailClosedMarker` is not exported); a backslash outside a
// path token, a typographic quote and a here-document handed to a shell are markers there that this test does not repeat, and
// the Why line does not name them.
const WHY_MARKER_RE = /[$`{()]/u;

export const commandCarriesNamedMarker = (text) =>
  WHY_MARKER_RE.test(text) || WHY_NESTED_POSIX_SHELL_RE.test(text) || WHY_NESTED_WINDOWS_SHELL_RE.test(text);

export function portableCleanupBaselineFailure(binding, commit, procCtx) {
  const selectedState = projectStateRelPath(binding.projectDir);
  let shown = spawnSync(
    "git",
    ["-C", binding.projectDir, "show", `${commit}:${selectedState}`],
    { env: procCtx?.env, encoding: "utf8", timeout: 5000 },
  );
  if (shown.status !== 0) {
    const compatibilityState = selectedState === NEUTRAL_STATE ? LEGACY_STATE : NEUTRAL_STATE;
    shown = spawnSync(
      "git",
      ["-C", binding.projectDir, "show", `${commit}:${compatibilityState}`],
      { env: procCtx?.env, encoding: "utf8", timeout: 5000 },
    );
  }
  // Projects without portable Pipeline State retain the guard's historical
  // behavior. Once the State exists at the exact pushed commit, malformed
  // Continuity or a machine-local binding is a hard publication defect.
  if (shown.status !== 0) return null;
  let state;
  try {
    state = JSON.parse(String(shown.stdout));
  } catch {
    return "published Pipeline State is not valid JSON";
  }
  const continuity = state?.continuity;
  if (continuity === undefined || continuity === null) return null;
  if (!continuity || typeof continuity !== "object" || Array.isArray(continuity)
    || !continuity.runtime || typeof continuity.runtime !== "object"
    || Array.isArray(continuity.runtime)
    || !Object.hasOwn(continuity.runtime, "sessionCleanup")) {
    return "published Pipeline Continuity has no unambiguous runtime.sessionCleanup baseline";
  }
  return continuity.runtime.sessionCleanup === null
    ? null
    : "published Pipeline Continuity still binds a machine-local sessionCleanup handle";
}

/**
 * The hook host can run from the primary checkout even when the shell command
 * originates in a linked worktree.  An explicit attached branch is therefore
 * authoritative for evidence location: resolve it through Git's own worktree
 * registry and only use the matching worktree when it still resolves to the
 * exact pushed commit.  Detached/OID sources retain the bound command project.
 */
export function resolveEvidenceProject(binding, commit, procCtx) {
  const symbolic = spawnSync("git", ["-C", binding.projectDir, "rev-parse", "--symbolic-full-name", "--verify", "--end-of-options", binding.source], {
    env: procCtx?.env,
    encoding: "utf8",
    timeout: 5000,
  });
  const sourceRef = symbolic.status === 0 ? symbolic.stdout?.trim() : "";
  // Git's resolved symbolic ref, rather than the command spelling, determines
  // whether this is an attached branch source.  A short branch name therefore
  // receives the same exact-worktree/OID binding as refs/heads/<branch>, while
  // detached and literal-OID sources retain the bound command project.
  if (!sourceRef.startsWith("refs/heads/")) {
    return { ok: true, projectDir: binding.projectDir };
  }

  const listed = spawnSync("git", ["-C", binding.projectDir, "worktree", "list", "--porcelain"], {
    env: procCtx?.env,
    encoding: "utf8",
    timeout: 5000,
  });
  if (listed.status !== 0) {
    return { ok: false, reason: "the explicit source branch worktree registry cannot be resolved" };
  }

  const worktrees = [];
  for (const block of listed.stdout.split("\n\n")) {
    const lines = block.split("\n");
    const path = lines.find((line) => line.startsWith("worktree "))?.slice("worktree ".length);
    const branch = lines.find((line) => line.startsWith("branch "))?.slice("branch ".length);
    if (path) worktrees.push({ path, branch });
  }
  // The command's resolved project directory is authoritative when it is an
  // attached worktree for the precise source branch.  A hook may itself run
  // from a different checkout, and Git permits multiple linked worktrees for
  // one branch in exceptional maintenance cases; selecting the first registry
  // entry there would test a different tree than the one the operator named.
  // Keep the fresh HEAD read below: porcelain output is only the membership
  // proof, not evidence that survives a concurrent ref movement.
  let worktree = worktrees.find((entry) => entry.path === binding.projectDir && entry.branch === sourceRef)?.path ?? null;
  if (!worktree) {
    // Existing exact-registry fallback for callers whose bound directory is
    // not an attached source worktree.  It remains fail-closed below if the
    // selected attached branch no longer resolves to the pushed commit.
    worktree = worktrees.find((entry) => entry.branch === sourceRef)?.path ?? null;
  }
  if (!worktree) {
    return { ok: false, reason: "the explicit source branch has no matching attached worktree" };
  }
  const head = spawnSync("git", ["-C", worktree, "rev-parse", "--verify", "--end-of-options", "HEAD^{commit}"], {
    env: procCtx?.env,
    encoding: "utf8",
    timeout: 5000,
  });
  if (head.status !== 0 || head.stdout?.trim() !== commit) {
    return { ok: false, reason: "the explicit source branch worktree does not resolve to the pushed source commit" };
  }
  return { ok: true, projectDir: worktree };
}

export function resolvedPushSourceRef(binding, procCtx) {
  const source = spawnSync(
    "git",
    ["-C", binding.projectDir, "rev-parse", "--symbolic-full-name", "--verify", "--end-of-options", binding.source],
    { env: procCtx?.env, encoding: "utf8", timeout: 5000 },
  );
  const ref = source.status === 0 ? source.stdout?.trim() : "";
  return ref.startsWith("refs/heads/") ? ref : null;
}

/**
 * PUSHSIG F1: are two directory spellings the same directory? Compared by native real path, so a
 * symlink, a Windows junction, an 8.3 short name or a drive-letter case difference all collapse.
 * Never by lower-casing: a case-sensitive directory on a case-insensitive platform would then
 * merge two different trees. Any fault answers `false`, which keeps the strict clean-tree check.
 */
export function sameRealDirectory(left, right) {
  try {
    return realpathSync.native(left) === realpathSync.native(right);
  } catch {
    return false;
  }
}

/**
 * NVA-W1-SCRATCHBIND (backlog: 2026-08-08-the-scratch-cleanup-mechanism-exists-but-no-event-
 * calls-it.md, Point 3): a READ-ONLY, non-blocking advisory surfaced only on the all-green
 * push path -- never a new finding pushed into `failures`/`securityFailures`, and never able
 * to make a push block. Reuses `planOrphanScratchRetirement` exactly as it was already built
 * for this purpose (no `mkdirSync`, no `physicalScratchRoot` call -- read-only by construction,
 * mirroring this file's own `{ create: false }` discipline for other evidence reads).
 *
 * Operates on `fallbackProjectDir()` (the governed session root), not `projectDir` (the pushed
 * repository): scratch/ descriptors are bound to the session's own working repo -- the same
 * root every other piece of push-gate evidence in this file already resolves from (see the
 * ADR-0056 waiver / external-push-ledger comments above for the identical projectDir-vs-
 * fallbackProjectDir() distinction).
 *
 * Fails open unconditionally: any fault in the observer itself (not a git repo, no descriptor
 * directory yet, a malformed descriptor) is swallowed and yields no advisory, never a block --
 * this function can only ever return `null` or an advisory string, never throw.
 *
 * Surfaces only `sessionId` and the already-relative `scratchRelativePath` (e.g.
 * "scratch/abc-1234") -- never the absolute `descriptorPath` the observer also returns, which
 * would leak a machine-local directory layout into a message that travels into the session
 * transcript (SEC-01, the same discipline this file already applies to operand text elsewhere).
 */
export function buildScratchOrphanAdvisory(rootDir) {
  let entries;
  try {
    entries = planOrphanScratchRetirement({ rootDir });
  } catch {
    return null;
  }
  if (!Array.isArray(entries)) return null;
  const orphans = entries.filter((entry) => entry?.status === "orphan");
  if (orphans.length === 0) return null;
  const summary = orphans
    .map((entry) => `${entry.sessionId} (${entry.scratchRelativePath ?? "path unavailable"})`)
    .join(", ");
  return `[guard-push] ADVISORY (non-blocking): ${orphans.length} orphaned scratch descriptor(s) `
    + `found: ${summary}. These are swept automatically on a future pipeline-start bootstrap; `
    + "no action is required to push.";
}
