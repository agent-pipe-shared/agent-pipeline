#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0

import { readFileSync } from "node:fs";
import { err, exit, runGuardBody } from "../lib/guard-run.mjs";
import { isAbsolute, join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { loadManifest, gateConfig } from "../lib/manifest.mjs";
import { authorizeAuditProofFollowUp, authorizeRecordedReleaseTag, authorizeReleaseIncludedPush, isConsumerReleaseProject } from "../lib/critical-action-authorization.mjs";
import { criticalProofWaiverFor } from "../lib/critical-human-proof-policy.mjs";
import { checkpointAuditRecord, recordCheckpointPushAttempt } from "../lib/checkpoint-push-audit.mjs";
import { checkCheckpointPushApproval, checkpointApprovalMode, classifyCheckpointPorcelain } from "../lib/checkpoint-push-approval.mjs";
import { formatArchitectureCurrencyRefusal, inspectArchitecturePushCurrency } from "../lib/architecture-push-currency.mjs";
import { classifyPublishedTagPush, RELEASE_TAG_REF } from "../lib/published-tag-push.mjs";
import { stripQuotedSegments, tokenizeArgv, commandIsGitPush } from "../lib/git-cmd.mjs";
import { classifyGhCommand } from "../lib/gh-cmd.mjs";
import { CHECKPOINT_LANE, classifyPushDestination, validCheckpointIntent } from "../lib/push-destination-policy.mjs";
import { reportScratchCustody } from "../lib/scratch-custody-report.mjs";
import { observeGovernanceScope } from "../lib/governance-scope.mjs";
import { isDirectInvocation as isGovernanceHookEntry } from "../lib/entrypoint.mjs";
import { attestationFailureDiagnostic, attestedMainPublication, checkAnonymousPublicPush, commandAfterDocumentedOverridePrefix, fallbackProjectDir, gitInvocationIndex, isForgedOverridePrefix, manifestFindingText, matchAdapters, namedSshIdentityRefusal, pipelineStateScriptRef, projectManifestRelPath, projectStateRelPath, provenInlineProgramNotPush, provenNonPushMarkerCandidate, provenReadOnlySearch, publicationCommandFromInvocation, publicationReferenceMatches, readPublicationMode, resolveSourceCommit, splitShellSegments, validatePublicationAuthorization } from "./guard-push-part-1.mjs";
import { buildScratchOrphanAdvisory, checkReleaseTagAncestry, collectTriggerPatterns, commandCarriesNamedMarker, portableCleanupBaselineFailure, resolveEvidenceProject, resolvePushedTagRef, resolvedPushSourceRef, runDeployBranch, sameRealDirectory } from "./guard-push-part-2.mjs";
import { evaluateProtectedPushGate } from "./guard-push-part-3.mjs";

// Repository admission precedes hook input hardening and all governed effects. A direct entry only: the dispatcher stands a guard down itself.
// C71 R3a: is this file the process entry? Node 24 answers it itself (import.meta.main); the path comparison of lib/entrypoint.mjs is the fallback only where that is
// undefined. Where neither can tell (no script path at all, or one that names no file) the hook must not exit 0 as if it had judged: the tail refuses.
const LAUNCHED_AS_HOOK = import.meta.main ?? isGovernanceHookEntry(import.meta.url);
const LAUNCH_UNDETERMINED = import.meta.main === undefined && !LAUNCHED_AS_HOOK && !(typeof process.argv[1] === "string" && process.getBuiltinModule("node:fs").existsSync(process.argv[1]));
if (LAUNCHED_AS_HOOK && !observeGovernanceScope({ rootDir: process.env.CLAUDE_PROJECT_DIR ?? process.cwd() }).requiresEnforcement) process.exit(0);

// ADR-0127 D2 (design slice S4): the rule body below is `evaluatePreToolUse(input, ctx)`. It never calls `process.exit` and never touches the process
// streams: `exit`/`err` (lib/guard-run.mjs) end it and write its stderr, `runGuardBody` turns that into `{ exitCode, stdout, stderr }`. The direct
// entry at the end of this file reads stdin, calls it and exits exactly as before. The per-call state (`releaseTagAncestryNotice`, `emit`,
// `allowExit`) lives inside the function. Every `emitFn` call of the part files sits outside a `try` whose `catch` would swallow an exit.
export async function evaluatePreToolUse(input, ctx) {
return runGuardBody(async () => {
// C71 GP (ADR-0127 D2): the process is read only here, through the context. The direct entry below passes `process.env` and `process.cwd()`, so its behaviour is
// unchanged; the Codex and Antigravity adapters pass the env and the project root they would have given the spawned child. `procCtx` goes to the part files, every
// `fallbackProjectDir` call and every git child (`env: procCtx.env`).
const procCtx = { env: ctx?.env ?? process.env, cwd: ctx?.cwd ?? process.cwd() };

// NVA-B-TAGNOTICE3: deferred release-tag-ancestry skip notice, set by
// `checkReleaseTagAncestry()` further below when refs/remotes/origin/main is absent
// locally. Declared here (call scope, next to `emit`) rather than local to that
// function so both `emit` and `allowExit` can read it regardless of call order --
// `checkReleaseTagAncestry` always runs, and therefore always has a chance to set it,
// before any exit point that reads it. Mirrors `scratchAdvisory`'s own shape (build once,
// consumed once at a terminal exit) without touching that variable or its call site.
let releaseTagAncestryNotice = null;

function emit(code, lines) {
  // Any pending release-tag-ancestry notice rides along on the FIRST exit this process
  // ever takes, whatever exit that is (block, another warn, or the plain allow routed
  // through `allowExit` below) -- AC-3: this never suppresses, replaces, or duplicates
  // the caller's own outcome, it only prepends one more line ahead of it in the same
  // single stderr write.
  const allLines = releaseTagAncestryNotice ? [releaseTagAncestryNotice, ...lines] : lines;
  err(allLines.filter(Boolean).join("\n") + "\n");
  exit(code);
}

/**
 * The ordinary "nothing failed" exit, used at every terminal allow point reachable AFTER
 * `checkReleaseTagAncestry()` may have run. hooks.json's own exit-code contract assigns
 * stderr NO reader at exit 0 ("0 allow" -- no "stderr to ..." clause, unlike exit 1 or 2).
 * A bare `process.exit(0)` at any of those points would therefore silently discard a
 * pending `releaseTagAncestryNotice`, on precisely the ordinary clean-allow path the
 * notice exists to reach. When a notice is pending, route through `emit(1, [])` instead:
 * exit 1 is STILL an allow under the same contract ("1 allow + config warning, stderr to
 * the user"), and `emit` above already prepends the pending notice, so this stays a
 * one-line call at every site that needs it -- the same deferred-build/emit(1)-at-the-end
 * shape `scratchAdvisory` already uses, reused rather than duplicated as a second
 * mechanism.
 */
function allowExit() {
  if (releaseTagAncestryNotice) emit(1, []);
  else exit(0);
}

// ---- read tool input (fail-open) --------------------------------------------------
let rawCommand = "";

// The declared execution directory for THIS exact command, when the host adapter
// supplies one. Antigravity's `run_command` tool carries its own `Cwd` argument,
// distinct from the directory the adapter happens to spawn this guard process in
// -- neither Claude Code's nor Codex's Bash tool has an equivalent field, and
// their `process.cwd()` already IS the real execution directory. Left `null` for
// every existing caller that never populates it (AGY-FIX-PUSHGUARD route 1: without
// this, a declared execution directory that differs from the guard's own spawn cwd
// makes every check below evaluate the WRONG repository's evidence/approval state
// while the real push targets a different one).
let declaredCwd = null;

try {
  rawCommand = String(input?.tool_input?.command ?? "");
  const cwdCandidate = typeof input?.tool_input?.cwd === "string" && input.tool_input.cwd.trim() !== ""
    ? input.tool_input.cwd
    : (typeof input?.cwd === "string" && input.cwd.trim() !== "" ? input.cwd : null);
  declaredCwd = cwdCandidate;
} catch {
  exit(0); // fail-open: guard is a safety net, not a prison
}
if (!rawCommand) exit(0);

/**
 * Resolve the directory THIS push command actually executes in. Prefers a host-
 * declared cwd over the guard process's own `process.cwd()` -- see `declaredCwd`
 * above for why the two can legitimately differ. Never anchors the critical-proof
 * boundary (`fallbackProjectDir`, further down) -- that function stays deliberately
 * pinned to the GOVERNED session's own directory (PG12s13), never to a declared
 * push target, which is exactly the widening this helper must not cause there.
 */
function resolveShellCwd() {
  if (typeof declaredCwd !== "string" || declaredCwd.trim() === "") return procCtx.cwd;
  return isAbsolute(declaredCwd) ? declaredCwd : resolve(procCtx.cwd, declaredCwd);
}

const cmd = commandAfterDocumentedOverridePrefix(rawCommand);

if (!cmd) exit(0);

// ---- push detection (single shared source of truth, lib/git-cmd.mjs) ---------------
// The three-branch decision (heredoc-aware whole-string regex + env-skipping
// positional `directPush` + `shellWrapperPush`) now lives once in
// `commandIsGitPush` (../lib/git-cmd.mjs) -- see that function's header for the full
// heredoc-safety property list this preserves verbatim. codex-pretool-guard.mjs calls
// the SAME function so the two guards' push detection can never independently drift
// (NVA-A7FIX-2, fixing Critic F-1: a caller that reimplemented only the whole-string
// branch silently lost detection for shapes like `git.exe -C repo push` or
// `sh -c "git push"`).
// Shared delivery refusals precede the non-push fast path. Read-only/data and
// the existing PR-create lane remain unchanged; this grants no delivery authority.
let ghDelivery = classifyGhCommand(cmd);

if (ghDelivery.kind === "refused" && ghDelivery.code === "DELIVERY-GH-UNCLASSIFIED") {
  if (provenReadOnlySearch(cmd, procCtx.env.CLAUDE_PROJECT_DIR || procCtx.cwd)) exit(0);
  for (const seg of splitShellSegments(cmd)) {
    const segDelivery = classifyGhCommand(seg.trim());
    if (segDelivery.kind === "refused" && segDelivery.code !== "DELIVERY-GH-UNCLASSIFIED") {
      ghDelivery = segDelivery;
      if (segDelivery.code === "DELIVERY-UNSUPPORTED-PLATFORM-MERGE") break;
    }
  }
}

if (ghDelivery.kind === "refused") emit(2, [
  `[guard-push] ${ghDelivery.code}: ${ghDelivery.reason}`,
]);

const isPush = commandIsGitPush(cmd);

if (!isPush) exit(0); // fast path: not a push at all

// C72 W4-G3 (C69): a push candidate led by a PIPELINE_GUARD_OVERRIDE assignment that is not the documented form is a forged override. Refused as such, under its own code, instead of
// falling through to "push target is not unambiguous". Nothing here admits anything: the documented forms are stripped above and still meet every push rule below.
if (isForgedOverridePrefix(cmd)) {
  emit(2, [
    "BLOCKED (guard-push, plugin pipeline-core): GUARD-PUSH-FORGED-OVERRIDE: the PIPELINE_GUARD_OVERRIDE assignment in front of this command is not a documented override value (it carries a $ expansion, a backtick, a backslash, a shell metacharacter or an unterminated quote), so it is treated as forged and the push is refused.",
    "A documented value is one quoted or plain word such as PIPELINE_GUARD_OVERRIDE=\"GG-03|<token>|<reason>\"; it never authorizes a push to a protected branch, and a forged one authorizes nothing.",
  ]);
}

if (provenNonPushMarkerCandidate(cmd)) exit(0); // marker-only candidate proven to be a plain non-push read or commit

if (provenReadOnlySearch(cmd, procCtx.env.CLAUDE_PROJECT_DIR || procCtx.cwd)) exit(0); // C23: a read-only rg/grep search that only names git inside its pattern


/**
 * `detectionTokens` below is a SEPARATE concern from push detection above:
 * `resolveDeclaredPushProject` and `declaresCrossRepositoryPush` further down reuse it
 * to resolve WHICH repository a declared push targets and to detect cross-repository
 * ambiguity, not to decide whether the command is a push at all. Recomputed locally
 * (same env-skip logic `commandIsGitPush` uses internally, kept separate rather than
 * exported/shared because it serves this unrelated purpose here).
 */
const rawDetectionTokens = tokenizeArgv(cmd);

const detectionTokens = (() => {
  let index = 0;
  while (/^[A-Za-z_][A-Za-z0-9_]*=/u.test(rawDetectionTokens[index] ?? "")) index += 1;
  if (/^env(?:\.exe)?$/i.test(rawDetectionTokens[index] ?? "")) {
    index += 1;
    while (/^[A-Za-z_][A-Za-z0-9_]*=/u.test(rawDetectionTokens[index] ?? "")) index += 1;
  }
  return index === 0 ? rawDetectionTokens : rawDetectionTokens.slice(index);
})();

/**
 * Bind one push invocation to one repository and one source commit.  This is
 * intentionally a small accepted grammar: a guard cannot prove evidence freshness
 * for a shell bundle, a bulk push, or repository overrides with different
 * git-dir/work-tree semantics. A colon-less (implicit-destination) refspec IS
 * accepted, and its destination is resolved below to `refs/heads/<branch>` for
 * the ordinary/default case only (PHX-WP-GUARDPUSH-REFSPEC-RESOLVE) -- see
 * `resolveImplicitPushDestination`.
 */
function parsePushBinding(rawCmd) {
  let singleQuoted = false;
  let doubleQuoted = false;
  let escaped = false;
  for (const ch of rawCmd) {
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === "\\" && !singleQuoted) {
      escaped = true;
      continue;
    }
    if (!singleQuoted && (ch === "$" || ch === "`" || "*?[]{}~".includes(ch))) {
      return { ok: false, reason: "push command contains shell expansion or glob syntax" };
    }
    if (ch === "'" && !doubleQuoted) singleQuoted = !singleQuoted;
    else if (ch === '"' && !singleQuoted) doubleQuoted = !doubleQuoted;
  }
  if (singleQuoted || doubleQuoted || escaped) return { ok: false, reason: "push command quoting is incomplete or ambiguous" };

  const shellShape = stripQuotedSegments(rawCmd);
  if (/&&|\|\||[;|\n\r`<>]|\$\(/.test(shellShape)) {
    return { ok: false, reason: "push must be a standalone command (no shell bundle, pipe, redirection, or substitution)" };
  }

  const tokens = tokenizeArgv(rawCmd);
  if (tokens[0]?.toLowerCase() !== "git") return { ok: false, reason: "push command prefix is ambiguous" };

  let i = 1;
  let gitC = null;
  // C75 M2 (R-20): ONE `-c core.sshCommand=<value>` may sit beside `-C`, in either order. It is only parsed here; `namedSshIdentityRefusal` decides whether the value is the recorded identity.
  let sshCommand;
  for (;;) {
    if (tokens[i] === "-C" && gitC === null) {
      gitC = tokens[i + 1];
      if (!gitC) return { ok: false, reason: "git -C requires one repository path" };
      i += 2;
    } else if (tokens[i] === "-c" && sshCommand === undefined && tokens[i + 1]?.startsWith("core.sshCommand=")) {
      sshCommand = tokens[i + 1].slice("core.sshCommand=".length);
      i += 2;
    } else break;
  }
  if (tokens[i]?.toLowerCase() !== "push") {
    return { ok: false, reason: "only git [-C <path>] push is accepted; other global repository overrides are ambiguous" };
  }
  i += 1;

  const safeFlags = new Set(["--dry-run", "--porcelain", "--verbose", "-v", "--quiet", "-q", "--atomic", "--no-atomic", "--set-upstream", "-u"]);
  const positionals = [];
  for (; i < tokens.length; i++) {
    const token = tokens[i];
    if (safeFlags.has(token)) continue;
    if (token.startsWith("-")) {
      return { ok: false, reason: "push option cannot be bound to exactly one source commit" };
    }
    positionals.push(token);
  }
  if (positionals.length !== 2) {
    return { ok: false, reason: "push must name exactly one remote and one explicit source refspec" };
  }

  const [remote, refspec] = positionals;
  const colon = refspec.indexOf(":");
  const source = colon === -1 ? refspec : refspec.slice(0, colon);
  let destination = colon === -1 ? null : refspec.slice(colon + 1);
  if (!remote || !source || (colon !== -1 && !destination) || source.startsWith("+")) {
    return { ok: false, reason: "push refspec is deleting, forced, or otherwise source-ambiguous" };
  }

  const shellCwd = resolveShellCwd();
  const candidateDir = gitC ? (isAbsolute(gitC) ? gitC : resolve(shellCwd, gitC)) : shellCwd;
  const rootResult = spawnSync("git", ["-C", candidateDir, "rev-parse", "--show-toplevel"], {
    env: procCtx.env,
    encoding: "utf8",
    timeout: 5000,
  });
  if (rootResult.status !== 0 || !rootResult.stdout?.trim()) {
    return { ok: false, reason: "push repository cannot be resolved to a non-bare worktree" };
  }
  const projectDir = rootResult.stdout.trim();
  if (destination === null) {
    destination = resolveImplicitPushDestination(projectDir, remote, source);
  }
  return { ok: true, projectDir, source, destination, remote, refspec, ...(sshCommand === undefined ? {} : { sshCommand }) };
}

/**
 * PHX-WP-GUARDPUSH-REFSPEC-RESOLVE. Mirrors git's own default push-refspec
 * resolution, but ONLY for the ordinary/unconfigured case: a bare (colon-less)
 * branch name pushed to a remote that has no `remote.<name>.push` override
 * resolves, on an ordinary unconfigured remote, to `refs/heads/<branch>` on
 * both sides -- so `git push origin <branch>` and
 * `git push origin <branch>:refs/heads/<branch>` are the same push. This
 * function does NOT attempt to reproduce git's full remote-refspec-config
 * resolution: if the remote HAS a configured push refspec (any
 * `remote.<name>.push` value), or the source is not an ordinary bare branch
 * name (already a full `refs/...` ref, which resolves to itself with no
 * guessing needed, or the symbolic ref `HEAD`, whose target depends on the
 * checkout this guard must not assume), this returns `null` unchanged --
 * exactly today's behavior -- rather than guess.
 *
 * A bare name is also not automatically a branch: git's own ref DWIM lookup for an
 * unqualified push source checks `refs/tags/<name>` before `refs/heads/<name>`, so
 * `git push origin <tagname>` writes `refs/tags/<tagname>`, never `refs/heads/<tagname>`
 * -- and a name that resolves to BOTH a tag and a branch is exactly as ambiguous. This
 * function therefore confirms `source` names an existing local branch, and that no
 * same-named local tag pre-empts it, before returning the `refs/heads/<source>` guess;
 * either way, "cannot be established as a branch" returns `null`, same as the other
 * declined cases above -- a binding this guard authorizes against must be observed, not
 * synthesised.
 */
function resolveImplicitPushDestination(projectDir, remote, source) {
  if (source.startsWith("refs/")) return source;
  if (source === "HEAD") return null;
  const configuredPush = spawnSync(
    "git", ["-C", projectDir, "config", "--get-all", `remote.${remote}.push`],
    { env: procCtx.env, encoding: "utf8", timeout: 5000 },
  );
  // git config exit codes: 0 = at least one value found (a non-default push refspec IS
  // configured -- do not guess), 1 = the key is simply absent (the ordinary/default
  // case this function resolves). Any other status means the lookup itself failed
  // (e.g. an unreadable config) -- fail closed to "unresolved", same as today.
  if (configuredPush.status === 0 && configuredPush.stdout?.trim()) return null;
  if (configuredPush.status !== 1) return null;
  // Confirm `source` is actually a local branch (and not shadowed by a same-named local
  // tag, which git's own DWIM order would prefer) before guessing refs/heads/<source>.
  const headRef = spawnSync(
    "git", ["-C", projectDir, "show-ref", "--verify", "--quiet", `refs/heads/${source}`],
    { env: procCtx.env, timeout: 5000 },
  );
  if (headRef.status !== 0) return null; // no local branch by this name -- cannot resolve as a branch push.
  const tagRef = spawnSync(
    "git", ["-C", projectDir, "show-ref", "--verify", "--quiet", `refs/tags/${source}`],
    { env: procCtx.env, timeout: 5000 },
  );
  if (tagRef.status === 0) return null; // same-named local tag exists -- ambiguous; don't guess.
  return `refs/heads/${source}`;
}

function resolveDeclaredPushProject(rawCmd, allowWrapper = true) {
  for (const segment of splitShellSegments(rawCmd)) {
    const tokens = tokenizeArgv(segment.trim());
    const gitIndex = gitInvocationIndex(tokens);
    if (gitIndex !== -1) {
      let candidate = resolveShellCwd();
      let pushIndex = gitIndex + 1;
      if (tokens[gitIndex + 1] === "-C" && tokens[gitIndex + 2]) {
        candidate = isAbsolute(tokens[gitIndex + 2]) ? tokens[gitIndex + 2] : resolve(resolveShellCwd(), tokens[gitIndex + 2]);
        pushIndex = gitIndex + 3;
      }
      if (tokens[pushIndex]?.toLowerCase() === "push") {
        const result = spawnSync("git", ["-C", candidate, "rev-parse", "--show-toplevel"], {
          env: procCtx.env,
          encoding: "utf8",
          timeout: 5000,
        });
        if (result.status === 0 && result.stdout?.trim()) return result.stdout.trim();
      }
    }
  }
  if (allowWrapper && /^(?:(?:ba|z|da)?sh|pwsh|powershell|cmd)(?:\.exe)?$/i.test(detectionTokens[0] ?? "")) {
    for (const token of detectionTokens.slice(1)) {
      if (/\bgit(?:\.exe)?(?:\s+-C\s+\S+)?\s+push\b/i.test(token)) {
        const nested = resolveDeclaredPushProject(token, false);
        if (nested) return nested;
      }
    }
  }
  return null;
}

function declaresCrossRepositoryPush(rawCmd) {
  for (const segment of splitShellSegments(rawCmd)) {
    const tokens = tokenizeArgv(segment.trim());
    const gitIndex = gitInvocationIndex(tokens);
    if (gitIndex !== -1) {
      const pushIndex = tokens.findIndex((token, index) => index > gitIndex && token.toLowerCase() === "push");
      const globals = pushIndex === -1 ? [] : tokens.slice(gitIndex + 1, pushIndex);
      if (
        globals.some(
          (token) =>
            token === "-C" ||
            token === "--bare" ||
            token === "--git-dir" ||
            token.startsWith("--git-dir=") ||
            token === "--work-tree" ||
            token.startsWith("--work-tree=") ||
            token === "--namespace" ||
            token.startsWith("--namespace="),
        )
      ) return true;
    }
  }
  return detectionTokens.some(
    (token) => /\bgit(?:\.exe)?\b.*(?:\s-C\s|--git-dir|--work-tree|--namespace|--bare).*\bpush\b/i.test(token),
  );
}

const pushBinding = parsePushBinding(cmd);

// ADR-0056 §6. main was previously unreachable by any route except the fixed
// publication executor, which made "push without a release" impossible on the branch
// that matters most. It is now reachable by exactly one route: a push the key holder
// signed for this commit, this tree, this remote and this ref. Nothing else changes —
// the executor keeps its exclusive claim on exact-candidate publication authority, and
// the anonymous-public delivery path refuses main independently a few hundred lines up.
const mainPublicationAttempt = pushBinding.ok
  && (pushBinding.destination === "refs/heads/main"
    || (pushBinding.destination === null && new Set(["main", "refs/heads/main"]).has(pushBinding.source)));

// Only evaluated when actually needed (attestedMainPublication does real git/fs work).
const mainAttestation = mainPublicationAttempt ? attestedMainPublication(pushBinding, procCtx) : null;

// C20E-AP (AC-108), widened by the PO tile of 2026-11-10: the ONE evidence-only follow-up commit of an approved push or release (the approval proofs and the final Verify
// and Security records added to the audit bundle) is not covered by the approval of the commit it follows, so for exactly that commit the boundary above is not the deciding
// check; `authorizeAuditProofFollowUp` admits it, on any branch, only when its diff adds nothing but that bundle's proofs/ files. It does NOT allow the push: every later check
// (publication mode, deploy adapters, the manifest gate) still runs, and the block after the consumer release tag decides. Any other commit meets the boundary exactly as before.
const auditFollowUp = pushBinding.ok && typeof pushBinding.destination === "string" && pushBinding.destination.startsWith("refs/heads/") && !(mainPublicationAttempt && mainAttestation.authorized)
  ? authorizeAuditProofFollowUp({ projectDir: pushBinding.projectDir, anchorDir: fallbackProjectDir(procCtx), commit: resolveSourceCommit(pushBinding, procCtx), remote: pushBinding.remote, destination: pushBinding.destination })
  : null;

// PO tile 2026-11-10: a consumer release includes its push. The release approval stands in for the push approval of exactly its own commit to origin's main; Verify, Security and every other gate below still apply.
const releaseIncludedPush = mainPublicationAttempt && !mainAttestation.authorized && auditFollowUp?.ok !== true && pushBinding.destination === "refs/heads/main" && isConsumerReleaseProject(pushBinding.projectDir)
  ? authorizeReleaseIncludedPush({ projectDir: pushBinding.projectDir, anchorDir: fallbackProjectDir(procCtx), commit: resolveSourceCommit(pushBinding, procCtx), remote: pushBinding.remote, destination: pushBinding.destination })
  : null;

if (mainPublicationAttempt && !mainAttestation.authorized && auditFollowUp?.ok !== true && releaseIncludedPush?.ok !== true) {
  // NVA-N-PUSHDIAG: the refusal names WHICH predicate refused, never just that one did.
  // `mainAttestation.code` is always a typed identifier (PUSH-PROOF-*), never free text --
  // it names the predicate that refused, not how to satisfy it, so it carries nothing an
  // unauthorized caller could use to learn about the anchor or key material.
  const attestationDiagnostic = attestationFailureDiagnostic(mainAttestation.code, fallbackProjectDir(procCtx));
  const lines = [
    "BLOCKED (guard-push publication boundary): raw Bash/Git cannot publish refs/heads/main.",
    "Only the plugin-owned fixed publication executor may consume exact-candidate main authority; GG-03 and Human Guard Override do not widen it.",
    `The one exception is a push the human attested for this exact commit, tree, remote and ref (ADR-0056 §6); no such proof verified here (${attestationDiagnostic}).`,
  ];
  if (mainAttestation.code === "PUSH-PROOF-DESTINATION-UNRESOLVED") {
    // The colon-less form's destination could not be established at all (a configured
    // `remote.<name>.push` override, a same-named local tag, or a source not confirmed as
    // a plain local branch -- see resolveImplicitPushDestination's own docstring), so this
    // boundary never even reached an attestation check. Say so, and name the one form that
    // always resolves without guessing, rather than letting this render identically to an
    // attestation that was actually checked and failed.
    lines.push(
      "This push's destination ref could not be resolved from the colon-less form, so it was never checked against an attestation at all. Use the fully-qualified refspec instead: git push origin main:refs/heads/main.",
    );
  }
  emit(2, lines);
}

const ambiguousDynamicCrossRepo =
  !pushBinding.ok &&
  pushBinding.reason === "push command contains shell expansion or glob syntax" &&
  declaresCrossRepositoryPush(cmd);

if (ambiguousDynamicCrossRepo) {
  emit(2, ["BLOCKED (guard-push, plugin pipeline-core): push target is not unambiguous; dynamic cross-repository target cannot be bound safely."]);
}

const declaredProjectDir = pushBinding.ok ? pushBinding.projectDir : resolveDeclaredPushProject(cmd);

if (!pushBinding.ok && !declaredProjectDir && declaresCrossRepositoryPush(cmd)) {
  emit(2, ["BLOCKED (guard-push, plugin pipeline-core): push target is not unambiguous; cross-repository target cannot be resolved safely."]);
}

const projectDir = declaredProjectDir ?? fallbackProjectDir(procCtx);

function enforcePublicationAuthorization(mode, rawCmd, binding) {
  if (!mode.active) return;
  if (mode.error) {
    emit(2, [`BLOCKED (guard-push publication mode): ${mode.error}; ordinary/standing push approval is not a fallback.`]);
  }
  emit(2, [
    "BLOCKED (guard-push publication mode): raw Bash/Git cannot consume publication authority.",
    "Use the plugin-owned fixed publication executor; generic, standing, GG-03, and Human Guard Override authority remain closed.",
  ]);
  /*
   * The validation below remains intentionally unreachable during the schema
   * migration window. Keeping it here lets old projections receive a precise
   * malformed-state diagnosis above, while no raw command can cross the new
   * executor-only boundary.
   */
  const invocation = publicationCommandFromInvocation(rawCmd, binding);
  if (!invocation.ok) {
    emit(2, [
      `BLOCKED (guard-push publication mode): ${invocation.reason}.`,
      "Generic, standing, or differently shaped push approval cannot authorize a publication delivery.",
    ]);
  }
  const valid = [];
  for (const authorization of mode.authorizations) {
    const checked = validatePublicationAuthorization(authorization);
    if (!checked.ok) {
      emit(2, [`BLOCKED (guard-push publication mode): ${checked.reason}; typed authorization is fail-closed.`]);
    }
    const reference = mode.channels[authorization.channel];
    if (!publicationReferenceMatches(reference, authorization)) {
      emit(2, ["BLOCKED (guard-push publication mode): authorization is not bound to its redacted channel reference."]);
    }
    if (JSON.stringify(authorization.command) === JSON.stringify(invocation.command)) valid.push(authorization);
  }
  if (valid.length !== 1) {
    emit(2, [
      `BLOCKED (guard-push publication mode): exact typed authorization count is ${valid.length} (expected 1).`,
      "Generic, standing, or stale authorization cannot authorize this publication push.",
    ]);
  }
}

const publicationMode = readPublicationMode(projectDir);

enforcePublicationAuthorization(publicationMode, cmd, pushBinding);

// ---- manifest: gate config (fail-open on absent, WARN on genuinely unreadable) -----
const manifestResult = loadManifest(projectDir);

// Evaluated BEFORE the manifest-absent opt-in exit just below (unconditional, matching
// the main-publication-boundary check) -- `manifestResult.manifest?.release` is `undefined`
// when the manifest is absent or carries no release section, which the function above
// already treats as "no adapters declared, nothing to defer to".
checkReleaseTagAncestry(pushBinding, manifestResult.manifest?.release, { emitFn: emit, setAncestryNotice: (n) => { releaseTagAncestryNotice = n; }, procCtx });

if (manifestResult.status === "absent") allowExit(); // opt-in feature, nothing configured

const releaseSection = manifestResult.manifest?.release;

const hasRelease = Boolean(releaseSection) && typeof releaseSection === "object" && !Array.isArray(releaseSection);

const declaresPushDestinationPolicy = Boolean(manifestResult.manifest)
  && Object.hasOwn(manifestResult.manifest, "pushDestinationPolicy");

if (manifestResult.status === "invalid" && !hasRelease && !declaresPushDestinationPolicy) {
  const reason = manifestFindingText(manifestResult.errors?.[0]);
  emit(1, [
    `[guard-push] WARN: ${projectManifestRelPath(projectDir)} is invalid (${reason}).`,
    `Push-Gate is being skipped (fail-open, never silently marked blocking/passing) -- please fix.`,
  ]);
}

const manifest = manifestResult.manifest;

const pushGate = gateConfig(manifest, "push");

const guardActive = hasRelease || declaresPushDestinationPolicy || (pushGate && pushGate.mode !== "off");

if (!guardActive) allowExit();

if (!pushBinding.ok) {
  // C73 R1: one single-quoted inline interpreter program with no push, alias or include word is no push. It keeps the refusal it had at THIS site (nothing is admitted, and nothing is newly refused where
  // the gate is off or the manifest is absent: those exit above), but as what it is: no push claim, and a declaration that no override exists, so no adapter plans a push recovery for it.
  if (provenInlineProgramNotPush(cmd)) emit(2, [
    "BLOCKED (guard-push, plugin pipeline-core): GUARD-INLINE-PROGRAM-OPAQUE: this is one inline interpreter program (python or node with -c, -e or -p) that names git. It holds no push, alias or include word, so it is not treated as a push, but an inline program is opaque to the guard (it cannot read what the program does) and stays refused.",
    "Read the object without a program: `git show <rev>:<path> | head -n 40` for repository content, `git cat-file blob <id|rev:path> | sha256sum` for its hash, the native Read tool for a file. This needs no human override and none is offered.",
  ]);
  emit(2, [
    "BLOCKED (guard-push, plugin pipeline-core): push target is not unambiguous.",
    `Reason: ${pushBinding.reason}.`,
    // TR-C-F (toil T38, T42, T80, T82; Ruling 81): the fail-closed marker rule is kept (option B); the relief is procedural text.
    ...(commandCarriesNamedMarker(cmd)
      ? ["Why: a command that names git together with a ( ) { $ backtick or a nested shell -c is refused as a possible hidden push, even when it only reads or commits."]
      : []),
    // Live finding, candidate 27: `git config --local --get-regexp ^user\.` was refused and the run lost its only check of the local author.
    ...(cmd.includes("\\") && !/\bpush\b/iu.test(cmd)
      ? ["Why: a backslash next to git counts as a possible hidden push too. Write the pattern without one, for example `^user[.]` instead of `^user\\.`, and the same read passes."]
      : []),
    "Instead: commit with `git commit -F scratch/commit-msg/<slice>.txt -- <paths>` (message in a file, paths after the double dash), and for a search use rg -n <pattern> <file> rather than git grep.",
    // Critics read a fixed commit, so rg and a plain rev-parse suffix do not help them; these spellings pass this guard.
    ...(/\^\{(?:tree|commit)\}/u.test(cmd) ? ["For a commit's id and tree use `git log -1 --format=%H%x20%T <commit>`, which needs no braces."] : []),
    ...(/\sgrep\s/u.test(cmd) ? ["To search inside a commit, where rg cannot look, use `git grep -n -F <literal> <commit> -- <path>`, one literal per call, with no ( ) { $ or backslash."] : []),
  ]);
}

let invalidityNote = null;

if (hasRelease) {
  const outcome = runDeployBranch(releaseSection, manifestResult, cmd, { procCtx, projDir: projectDir, pBind: pushBinding, emitFn: emit, scriptRefFn: pipelineStateScriptRef, deployDirPair: { projectDir, anchorDir: fallbackProjectDir(procCtx) } });
  invalidityNote = outcome.invalidityNote;
}

const sourceCommit = resolveSourceCommit(pushBinding, procCtx);

if (!sourceCommit) {
  emit(2, ["BLOCKED (guard-push, plugin pipeline-core): the explicit push source does not resolve to one commit."]);
}

if (manifestResult.status !== "ok" && declaresPushDestinationPolicy) {
  emit(2, [
    "BLOCKED (guard-push destination policy): the explicit checkpoint policy is malformed or unrecognized.",
    "Fix the manifest policy before pushing; no partially parsed policy can select the lower-rigor lane.",
  ]);
}

// G20-42: for a CONSUMER project (decided from its shape: no Pipeline plugin manifests) a release tag v<n>.<n>.<n> is its release. The tag
// publishes nothing new (its commit was pushed under the push approval and the ancestry rule above holds), so what it needs is the one release
// approval bound to exactly this annotated tag and commit; any other release tag, or one with no approval, is refused with the command that
// records it. The Pipeline's own source checkout is not a consumer project and keeps its full gate below, unchanged.
if (true) {
  const releaseTagRef = resolvePushedTagRef(pushBinding, procCtx);
  if (releaseTagRef !== null && RELEASE_TAG_REF.test(releaseTagRef) && isConsumerReleaseProject(pushBinding.projectDir)) {
    const release = authorizeRecordedReleaseTag({ projectDir: pushBinding.projectDir, anchorDir: fallbackProjectDir(procCtx), tagRef: releaseTagRef, commit: sourceCommit });
    if (release.ok) {
      if (invalidityNote) emit(1, [invalidityNote]);
      allowExit();
    }
    // A LIGHTWEIGHT release tag is not a consumer release: it falls through to the full gate below, unchanged (Verify evidence and a push approval
    // bound to the tag destination), which still refuses it. Only an annotated release tag is judged here.
    if (release.code !== "RELEASE-TAG-NOT-ANNOTATED") {
      emit(2, [
        `BLOCKED (guard-push consumer release tag, plugin pipeline-core): ${release.code}: ${release.message}.`,
        `Fix: ${release.repair}`,
      ]);
    }
  }
}

// C20E-AP (AC-108): the admitted evidence-only follow-up commit publishes only the public approval proofs and final evidence records of a commit that was already approved and pushed.
// Its Verify evidence and push approval are bound to that earlier commit and cannot be met by a commit that adds no code, so they are the only checks it skips; what
// stays is every check above this block and the two that concern the pushed range itself: uncommitted evidence files and the anonymous-public identity range.
if (auditFollowUp?.ok === true) {
  const uncommitted = spawnSync("git", ["status", "--porcelain", "--", "specs", "docs", "backlog"], { env: procCtx.env, encoding: "utf8", cwd: pushBinding.projectDir });
  const problems = [
    ...(uncommitted.status === 0 && uncommitted.stdout.trim().length > 0 ? ["Uncommitted changes detected in specs/, docs/, or backlog/; commit them before pushing."] : []),
    ...checkAnonymousPublicPush(pushBinding, sourceCommit, procCtx),
  ];
  if (problems.length > 0) emit(2, ["BLOCKED (guard-push approval-proof follow-up, plugin pipeline-core): the follow-up commit is admitted without a second approval, but:", ...problems.map((problem) => `- ${problem}`)]);
  if (invalidityNote) emit(1, [invalidityNote]);
  allowExit();
}

// N27a / D206: a tag whose target is already published on THIS remote (a rollback tag on the pre-merge main commit) publishes
// nothing new, so Verify evidence and an approval for that old commit can neither be met nor mean anything. The ONE predicate
// is shared with the generated pre-push hook (lib/published-tag-push.mjs, which also states the trust assumption: a local
// remote-tracking ref of the same remote is the record of publication). Release tags and every tag on an unpublished commit
// keep the full gate below, unchanged; so does a tag that triggers a declared release adapter (a deployment is not nothing new).
if (true) {
  const publishedTagRef = resolvePushedTagRef(pushBinding, procCtx);
  const releaseTriggers = publishedTagRef !== null && hasRelease ? collectTriggerPatterns(releaseSection) : null;
  // An unreadable trigger declaration fails TOWARD the gate (collectTriggerPatterns' own contract), never toward the pass.
  const triggersReleaseAdapter = releaseTriggers !== null
    && (releaseTriggers.uncertain || matchAdapters([publishedTagRef], releaseTriggers.byAdapter).length > 0);
  if (publishedTagRef !== null && !triggersReleaseAdapter) {
    const published = classifyPublishedTagPush({
      projectDir: pushBinding.projectDir, remote: pushBinding.remote, tagRef: publishedTagRef, target: sourceCommit,
    });
    if (published.passes) {
      if (invalidityNote) emit(1, [invalidityNote]);
      allowExit();
    }
  }
}

const portableCleanupFailure = portableCleanupBaselineFailure(pushBinding, sourceCommit, procCtx);

if (portableCleanupFailure) {
  emit(2, [`BLOCKED (guard-push, plugin pipeline-core): ${portableCleanupFailure}.`]);
}

const evidenceProject = resolveEvidenceProject(pushBinding, sourceCommit, procCtx);

if (!evidenceProject.ok) {
  emit(2, [`BLOCKED (guard-push, plugin pipeline-core): ${evidenceProject.reason}.`]);
}

const evidenceProjectDir = evidenceProject.projectDir;

/**
 * The reduced lane is still candidate-bound: the named source must be the
 * checked-out candidate in its own attached worktree, whose whole tree is
 * clean. The one committed intent trailer is an immutable human statement and
 * the local git-common-dir ledger records the exact attempted delivery.
 *
 * PUSHSIG (design 3.4): in `signature` mode (and only there) the whole tree may be clean OR
 * carry exactly one dirty entry, the tracked state record modified in the work tree. That is
 * what `approve-push` leaves behind AFTER it signed the subject, so the record can never be
 * inside the commit it covers and committing it would move HEAD and stale the approval.
 * `stateRelPath` is the exempt record: it is non-null ONLY when the tree checked here is the
 * very directory this guard reads the approval from (`sameRealDirectory`, F1), because the
 * exemption rests on the verifier reading that work-tree file. It is null in every other mode
 * and whenever the pushed branch is attached in a different checkout, so those keep the strict
 * clean-tree check byte for byte.
 */
function checkpointEligibility({ binding, commit, projectDir, signatureMode = false, stateRelPath = null }) {
  const failures = [];
  const head = spawnSync("git", ["-C", projectDir, "rev-parse", "--verify", "HEAD^{commit}"], { env: procCtx.env, encoding: "utf8", timeout: 5000 });
  if (head.status !== 0 || head.stdout?.trim() !== commit) failures.push("checkpoint source is not the clean checked-out candidate");
  const status = spawnSync("git", ["-C", projectDir, "status", "--porcelain"], { env: procCtx.env, encoding: "utf8", timeout: 5000 });
  // The UNTRIMMED text: porcelain entries begin with a significant space, and a trim would
  // turn ` M <state>` into what reads as a staged `M <state>` (checkpoint-push-approval.mjs).
  const porcelain = status.status === 0
    ? classifyCheckpointPorcelain(status.stdout, stateRelPath === null ? [] : [stateRelPath])
    : { clean: false, approvalRecordOnly: false };
  if (!(porcelain.clean || (signatureMode && porcelain.approvalRecordOnly))) failures.push("checkpoint working tree is not clean");
  const trailers = spawnSync(
    "git",
    ["-C", projectDir, "show", "-s", "--format=%(trailers:key=Checkpoint-Intent,valueonly)", commit],
    { env: procCtx.env, encoding: "utf8", timeout: 5000 },
  );
  const values = trailers.status === 0 ? trailers.stdout.split("\n").map((value) => value.trim()).filter(Boolean) : [];
  if (values.length !== 1 || !validCheckpointIntent(values[0])) failures.push("checkpoint candidate needs exactly one bounded Checkpoint-Intent commit trailer");
  if (failures.length > 0) return { ok: false, failures };
  const tree = spawnSync("git", ["-C", projectDir, "rev-parse", `${commit}^{tree}`], { env: procCtx.env, encoding: "utf8", timeout: 5000 });
  if (tree.status !== 0 || !/^[0-9a-f]{40,64}$/i.test(tree.stdout?.trim() ?? "")) return { ok: false, failures: ["checkpoint candidate tree cannot be resolved"] };
  const currency = inspectArchitecturePushCurrency({ projectDir, commit, checkpoint: true });
  if (!currency.ok) return { ok: false, failures: [`architecture map currency cannot be checked: ${currency.reason}`] };
  const record = checkpointAuditRecord({
    commit,
    tree: tree.stdout.trim(),
    remote: binding.remote,
    destination: binding.destination,
    intent: values[0],
    stalenessDebt: currency.stalenessDebt,
  });
  if (!record) return { ok: false, failures: ["checkpoint audit record cannot be constructed"] };
  return { ok: true, record };
}

const pushDestination = classifyPushDestination({
  manifestStatus: manifestResult.status,
  policy: manifest?.pushDestinationPolicy,
  binding: { ...pushBinding, sourceRef: resolvedPushSourceRef(pushBinding, procCtx) },
});

if (!pushGate || pushGate.mode === "off") {
  if (declaresPushDestinationPolicy) {
    emit(2, [
      "BLOCKED (guard-push destination policy): an explicit checkpoint policy requires an active strict push gate.",
      "Fix the push-gate configuration; a disabled or absent gate cannot be the fallback for protected destinations.",
    ]);
  }
  // Fall-matrix case B with NO active push gate: still surface the semantic-invalidity
  // WARN instead of exiting silently (pre-existing behavior emitted WARN for any push on
  // an invalid manifest). `invalidityNote` is null on every non-case-B path, so a valid
  // manifest keeps exiting 0 unchanged.
  if (invalidityNote) emit(1, [invalidityNote]);
  allowExit();
}

// C75 M2 (R-20): where a push gate is active, a push that names its SSH identity is admitted past this check only when the value is the identity recorded for its remote; the push itself is then judged
// exactly like the plain form. Placed behind the gate-off exit on purpose: a repository with no push gate refuses nothing newly.
const sshIdentityRefusal = pushBinding.ok ? namedSshIdentityRefusal(pushBinding, procCtx) : null;
if (sshIdentityRefusal !== null) emit(2, [`BLOCKED (guard-push, plugin pipeline-core): ${sshIdentityRefusal.code}: ${sshIdentityRefusal.reason}`, sshIdentityRefusal.repair]);

if (pushDestination.lane === CHECKPOINT_LANE) {
  // PUSHSIG (design 3.3): in `signature` mode a checkpoint push additionally needs a current
  // Ed25519 `push` approval bound to this exact commit, remote and destination. `chat` and
  // `standing-approved` keep today's behaviour. No Verify/security/Critic evidence is read.
  // The waiver is read from the GOVERNED SESSION ROOT, never the pushed repository (T6 F1: the
  // target must not be able to stand its own gate down). A fault in that read answers `null`,
  // which the classifier resolves to `signature`, so a fault can only tighten. It is caught
  // here because an uncaught throw exits 1, which this hook's harness treats as ALLOW.
  let checkpointWaiver = null;
  try {
    checkpointWaiver = criticalProofWaiverFor(fallbackProjectDir(procCtx), "push");
  } catch {
    checkpointWaiver = null;
  }
  const checkpointSignatureMode = checkpointApprovalMode({ pushGate, waiver: checkpointWaiver }) === "signature";
  let checkpointStateRelPath = null;
  // PUSHSIG F1: the clean-tree check runs on `evidenceProjectDir` (the checkout the pushed branch
  // is attached in) but the approval below is read from `projectDir` (the command's bound
  // directory). The one-dirty-entry exemption is justified only by "the verifier reads this very
  // work-tree file", so it is granted ONLY when both are the same directory; otherwise the source
  // checkout must be strictly clean.
  let checkpointExemptStateRelPath = null;
  if (checkpointSignatureMode) {
    try {
      checkpointStateRelPath = projectStateRelPath(projectDir);
    } catch {
      checkpointStateRelPath = null; // no exempt path, and no state to read: strict
    }
    if (checkpointStateRelPath !== null && sameRealDirectory(evidenceProjectDir, projectDir)) {
      checkpointExemptStateRelPath = checkpointStateRelPath;
    }
  }
  const checkpoint = checkpointEligibility({
    binding: pushBinding,
    commit: sourceCommit,
    projectDir: evidenceProjectDir,
    signatureMode: checkpointSignatureMode,
    stateRelPath: checkpointExemptStateRelPath,
  });
  if (!checkpoint.ok) {
    emit(2, [
      "BLOCKED (guard-push feature checkpoint): the lower-rigor lane still requires a clean, exact candidate and committed human intent.",
      ...checkpoint.failures.map((failure) => `Reason: ${failure}.`),
    ]);
  }
  if (checkpointSignatureMode) {
    // Same state source as the protected lane's approval check (the pushed repository's own
    // state record); the trust anchor comes from the governed session root. An unreadable or
    // malformed record is `null`, which the shared verifier refuses as STATE-MISSING.
    let checkpointState = null;
    try {
      checkpointState = JSON.parse(readFileSync(join(projectDir, checkpointStateRelPath), "utf8"));
    } catch {
      checkpointState = null;
    }
    // The tree comes from the eligibility result, which resolved `<commit>^{tree}` in the same
    // source worktree. `resolveSourceTree()` is deliberately NOT used: it is declared further
    // down this file and reading it from here is a temporal-dead-zone ReferenceError.
    const checkpointTree = typeof checkpoint.record?.tree === "string" ? checkpoint.record.tree : null;
    let checkpointApproval;
    try {
      checkpointApproval = checkpointTree === null
        ? { ok: false, code: "PUSH-PROOF-CANDIDATE-UNRESOLVED", reason: "the pushed candidate's tree cannot be resolved" }
        : checkCheckpointPushApproval({
          projectDir,
          anchorDir: fallbackProjectDir(procCtx), // governed session root -- see attestedMainPublication
          state: checkpointState,
          candidate: { commit: sourceCommit, tree: checkpointTree },
          remote: pushBinding.remote,
          destination: pushBinding.destination,
          now: new Date().toISOString(),
        });
    } catch {
      // The shared verifier never throws, but this hook's own exit-1-is-allow harness makes any
      // escaped exception a silent admit; convert it to a refusal instead.
      checkpointApproval = {
        ok: false,
        code: "CHECKPOINT-APPROVAL-VERIFIER-FAULT",
        reason: "the approval check could not complete, so it refuses rather than guesses",
      };
    }
    if (!checkpointApproval.ok) {
      // Operand text is deliberately NOT interpolated (SEC-01): `remote` is any positional the
      // command supplied and can be a credential-bearing URL. The code and its fixed reason
      // are all the operator needs; the command they just ran names the rest.
      emit(2, [
        "BLOCKED (guard-push feature checkpoint): signature mode requires a current approval bound to this exact commit, remote and destination.",
        `Reason: ${checkpointApproval.code} (${checkpointApproval.reason}).`,
        "Run: node <plugin-root>/scripts/push-init.mjs --root <project-dir> --by <name> --remote <remote> --destination refs/heads/<branch> --checkpoint prints the single attended authorize-critical command for this commit (<plugin-root> is the absolute plugin root path the bootstrap printed); record the result with approve-push, then retry the push.",
      ]);
    }
  }
  const audit =recordCheckpointPushAttempt({ projectDir: evidenceProjectDir, record: checkpoint.record });
  if (!audit.ok) {
    emit(2, [
      "BLOCKED (guard-push feature checkpoint): the required local audit record could not be written.",
      `Reason: ${audit.reason}.`,
    ]);
  }
  allowExit();
}

// AC-18: an adopted architecture map must cover every declared public contract
// in the exact pushed candidate. The checkpoint lane above carries typed debt.
const architectureCurrency = inspectArchitecturePushCurrency({ projectDir: evidenceProjectDir, commit: sourceCommit });

if (!architectureCurrency.ok || architectureCurrency.stale) {
  emit(2, [
    "BLOCKED (guard-push architecture map): final candidate needs a current architecture map.",
    // The same text push-init and the Critic dispatch preflight print: each stale contract, its concept map, the sanctioned step.
    ...formatArchitectureCurrencyRefusal(architectureCurrency),
  ]);
}

const { failures, securityFailures, securityGate } = evaluateProtectedPushGate({ procCtx, evDir: evidenceProjectDir, evDirPair: { projectDir: evidenceProjectDir }, authDirPair: { projectDir, anchorDir: fallbackProjectDir(procCtx) }, srcCommit: sourceCommit, pBind: pushBinding, projDir: projectDir, loadedManifest: manifest, gate: pushGate, relIncluded: releaseIncludedPush, emitFn: emit, scriptRefFn: pipelineStateScriptRef });

const allFailures = [...failures, ...securityFailures];

if (allFailures.length === 0) {
  // NVA-W1-SCRATCHBIND: advisory only -- see buildScratchOrphanAdvisory's own doc comment.
  // emit(1, ...) still ALLOWS the push (hooks.json's own exit-code contract: 1 = allow +
  // config warning, shown to the user); the process.exit(0) below is reached only when there
  // is nothing to advise.
  const scratchAdvisory = buildScratchOrphanAdvisory(fallbackProjectDir(procCtx));
  let custodyReport;
  try {
    custodyReport = reportScratchCustody({ root: fallbackProjectDir(procCtx), pushCommit: sourceCommit });
  } catch {
    custodyReport = { schema: "pipeline.scratch-custody-report.v1", mode: "report-only", warnings: [{ code: "observer-unavailable" }], views: [] };
  }
  // A repository with no scratch custody manifest has nothing to account for: the
  // manifest-absent statuses are not findings. The custody report is report-only and
  // NEVER changes the exit code -- it is written to stderr and the allow verdict stands.
  const ABSENT_MANIFEST_CODES = new Set(["manifest-untracked", "manifest-unavailable", "candidate-unavailable"]);
  const custodyFindings = custodyReport.warnings.filter((w) => !ABSENT_MANIFEST_CODES.has(w.code));
  const custodyAdvisory = custodyFindings.length
    ? `[guard-push] WARN (report-only): scratch custody has ${custodyFindings.length} typed finding(s) for pushed source ${sourceCommit}.\n${JSON.stringify({ ...custodyReport, warnings: custodyFindings })}\nThis report does not change Push-Gate policy or refuse the push.`
    : null;
  if (scratchAdvisory) emit(1, [scratchAdvisory, custodyAdvisory]);
  if (custodyAdvisory) err(custodyAdvisory + "\n");
  allowExit(); // all-green -- allow (NVA-B-TAGNOTICE3: routes any pending ancestry notice through WARN=1 instead of discarding it at exit 0)
}

// PUSHWARN-1: each bucket's severity follows its OWN gate's mode, never the other
// gate's. `failures` (verify evidence, anonymous-public-push, approval) follows
// gates.push.mode, exactly as before this fix; `securityFailures` follows
// gates.security.mode instead. Either bucket demanding "blocking" makes the whole push
// block; only when every bucket carrying a finding is "warn" does the push stay
// non-blocking.
const pushBlocking = failures.length > 0 && pushGate.mode !== "warn";

const securityBlocking = securityFailures.length > 0 && securityGate?.mode !== "warn";

const message = [
  invalidityNote, // case B: non-null only for a semantic-invalid manifest with a release
  // section whose push is NOT deploy-triggering -- prepended, `emit`'s own
  // `.filter(Boolean)` drops it cleanly on every other path (`invalidityNote` stays null).
  `BLOCKED (guard-push, plugin pipeline-core): Push-Gate check failed (${allFailures.length} finding(s)):`,
  ...allFailures.map((f, i) => `  ${i + 1}. ${f}`),
];

if (pushBlocking || securityBlocking) emit(2, message); // some bucket demands blocking

emit(1, message); // every failing bucket here is configured "warn" -- non-blocking
}, input, ctx);
}

// ---- direct entry: the host starts this file as its own process -------------------------------------
if (LAUNCHED_AS_HOOK) {
  let raw = "";
  try { raw = readFileSync(0, "utf8"); } catch { /* unreadable stdin: the evaluator sees no input and allows (fail-open, as before) */ }
  let input = null;
  try { input = JSON.parse(raw); } catch { input = null; }
  const verdict = await evaluatePreToolUse(input, { raw, env: process.env, cwd: process.cwd() });
  if (verdict.stdout) process.stdout.write(verdict.stdout);
  if (verdict.stderr) process.stderr.write(verdict.stderr);
  process.exit(verdict.exitCode);
} else if (LAUNCH_UNDETERMINED) {
  process.stderr.write("BLOCKED (guard-push, plugin pipeline-core): GUARD-LAUNCH-UNDETERMINED: neither import.meta.main nor the script path says whether this file was started as a hook; it refuses instead of exiting 0 without judging.\n");
  process.exit(2);
}
