// SPDX-License-Identifier: SUL-1.0
// Guard module "human-guard-override-c34-3-core" (layer 2), split out of human-guard-override.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { readFileSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { parseGuardCommand } from "./guard-command-grammar-core.mjs";
import { commandIsGitPush, stripQuotedSegments, tokenizeArgv } from "./git-cmd.mjs";
import { boundedOpaqueCopyCommand } from "./copy-safe-command.mjs";
import { fail } from "./human-guard-override-patch-core.mjs";
import { LIFECYCLE_NOT_READY_CODE, SHA256, canonical, key, sha } from "./human-guard-override-c34-1-core.mjs";
import { actionPreview, authorEligiblePaths, authorSourceRoot, classifyPath, crossBoundaryEligible, crossRepositoryTargetRoot, denialRationale, exactGitSubcommand, exactLocalPluginInstall, hardBoundaryPath, lifecycleCoDenialSummary, patchPaths, pipelineSourcePath, protectedPath } from "./human-guard-override-c34-2-core.mjs";

// C23 (AC-108): the ONE dynamic line the transport below carries. At runtime-initialization-required the guard prints the onboarding's own
// observed nextAction (lib/guard/lifecycle-gate.mjs); Codex and Antigravity print this transported guidance instead of the guard's text, so
// without it they would still say "technical repair is required" and name no action. It is admitted only for that status, only once, only
// within the byte bound, and only in the exact shape the producer renders for it (`node <...>/project-onboarding-v3.mjs plan-runtime --root
// <root>` with its optional --runner/--intent, every word plain or single-quoted as shellWord() renders it): it is a line to read, never
// telemetry and never an admission (the guard's own exact-observed-action check is what admits running it).
export const LIFECYCLE_NEXT_ACTION_LINE_PREFIX = "Next onboarding action (run exactly this): ";

const LIFECYCLE_NEXT_ACTION_WORD = "(?:[A-Za-z0-9_@%+=:,./-]+|'[^'\\r\\n]*')";

const LIFECYCLE_NEXT_ACTION_LINE = new RegExp(
  `^${LIFECYCLE_NEXT_ACTION_LINE_PREFIX.replace(/[()]/gu, "\\$&")}node (?:[A-Za-z0-9_@%+=:,./-]*project-onboarding-v3\\.mjs|'[^'\\r\\n]*project-onboarding-v3\\.mjs') plan-runtime --root ${LIFECYCLE_NEXT_ACTION_WORD}(?: --runner (?:claude|codex|antigravity))?(?: --intent session)?$`,
  "u",
);

// Transport only existing fixed guidance. Unknown text, dynamic paths and
// command/action payloads never become recovery telemetry or new admission.
function lifecycleRecoveryGuidance(denial) {
  if (denial.guard !== "guard-lifecycle-ready.mjs") return [];
  const lines = String(denial.reason).split(/\r?\n/u);
  const header = lines.shift();
  const prefix = "BLOCKED (guard-lifecycle-ready, plugin pipeline-core): GUARD-LIFECYCLE-NOT-READY: ";
  if (!header.startsWith(prefix)) return [];
  const status = header.slice(prefix.length).match(/^Pipeline session readiness is ([a-z-]+)\.$/u)?.[1] ?? null;
  // C72b G1 (C16): the last line of every not-ready text is this one fixed command; Codex and Antigravity print this guidance instead of the guard's text, so it travels too (the three runners show the same next command).
  const allowed = new Set(["Re-run the typed project-onboarding-v3 session inspection and use only its returned nextAction.","Re-run the typed project-onboarding-v3 inspection and use only its returned nextAction.","Re-run the typed project-onboarding-v3 inspection with intent session and use only its returned nextAction.","Exact form: node <plugin-root>/scripts/project-onboarding-v3.mjs inspect --root <project root> --intent session"]);
  if (status === "intake-required" || status === "intake-design-questions-required") allowed.add("A scratch write stays admitted during intake: creating the repository's own scratch directory (mkdir or mkdir -p, including a nested path inside it) and any Edit/Write/NotebookEdit write whose resolved path is inside it.");
  const guidance = [];
  let bytes = 0;
  const nextActionAdmitted = (line) => status === "runtime-initialization-required"
    && Buffer.byteLength(line, "utf8") <= 2048 && LIFECYCLE_NEXT_ACTION_LINE.test(line)
    && !guidance.some((kept) => kept.startsWith(LIFECYCLE_NEXT_ACTION_LINE_PREFIX));
  for (const line of lines) {
    if (!(allowed.has(line) || nextActionAdmitted(line)) || guidance.includes(line)) continue;
    const size = Buffer.byteLength(line, "utf8");
    if (guidance.length === 4 || bytes + size > 2048) break;
    guidance.push(line); bytes += size;
  }
  return guidance;
}

// Pure refusal transport. Run before resolving a repository, eligibility, keys
// or a ledger. A human-only discard has no capability route; diagnostic shape
// refusals need a corrected read. Mixed diagnostic/authority sets retain the
// existing HGO decision path, and every original denial remains visible.
export function classifyNonLiftableGuardDenials(denials) {
  if (!Array.isArray(denials) || denials.length === 0) return null;
  const codes = denials.map(denial => denial?.guard === "guard-lifecycle-ready.mjs"
    ? String(denial.reason ?? "").match(/^BLOCKED \(guard-lifecycle-ready, plugin pipeline-core\): ([A-Z][A-Z0-9-]+):/u)?.[1] ?? null
    : null);
  // C28e (PO decision 2026-11-13): reopen-design is the PO's step like discard-feature; no capability and no signature delegates it.
  const reopenOnly = codes.includes("PO-REOPEN-HUMAN-ONLY");
  if (reopenOnly) {
    return {
      status: "non-liftable-recovery-required",
      code: "PO-REOPEN-HUMAN-ONLY",
      cause: denials.map(denial => String(denial.reason)).join("\n"),
      recoveryGuidance: [],
      coDenialSummary: null,
      nextAction: { kind: "repair-required", reason: 'Run reopen-design --by "<label>" --dry-run and put the printed cost to the PO, next to the Spec addendum for a correction inside implementation. Only the PO runs reopen-design itself, in their own terminal; a signature or chat approval cannot delegate it to the agent.' },
    };
  }
  const uninstallOnly = codes.includes("PO-UNINSTALL-HUMAN-ONLY");
  if (uninstallOnly) {
    return {
      status: "non-liftable-recovery-required",
      code: "PO-UNINSTALL-HUMAN-ONLY",
      cause: denials.map(denial => String(denial.reason)).join("\n"),
      recoveryGuidance: [],
      coDenialSummary: null,
      nextAction: { kind: "repair-required", reason: "Run only the read-only project-uninstall.mjs plan --root <root> preview and hand the printed planSha256 to the PO. Only the PO runs project-uninstall.mjs apply/resume or runner plugin uninstall/disable in their own terminal outside agent tools; neither chat nor signature override can delegate Pipeline disarm to the agent." },
    };
  }
  const humanOnly = codes.includes("PO-DISCARD-HUMAN-ONLY");
  const diagnosticOnly = codes.every(code => code === "GUARD-READ-COMMAND-UNSUPPORTED" || code === "GUARD-READ-TARGET-MISSING" || code === "GUARD-CONTROLPLANE-SCRIPT" || code === "GUARD-CONTROLPLANE-WRITE");
  // Antigravity greenfield 2026-11-08: GIT-03 says "no override for this rule" and an override block followed it. The message is the repair.
  if (denials.every(denial => String(denial?.guard) === "guard-git.mjs" && String(denial?.reason ?? "").startsWith("BLOCKED (git-guard GIT-03, plugin pipeline-core):"))) {
    return {
      status: "non-liftable-recovery-required",
      code: "GIT-03-MESSAGE-REFUSED",
      cause: denials.map(denial => String(denial.reason)).join("\n"),
      recoveryGuidance: [],
      coDenialSummary: null,
      nextAction: { kind: "repair-required", reason: "Rewrite the commit message as the refusal states and commit again. This refusal does not offer an override." },
    };
  }
  // Antigravity greenfield 2026-11-08: the producer command is the sanctioned route, so a capability would only land a receipt that is not evidence.
  if (denials.every(denial => /\bDRR-HAND-WRITTEN:/u.test(String(denial?.reason ?? "")))) {
    return {
      status: "non-liftable-recovery-required",
      code: "DRR-HAND-WRITTEN",
      cause: denials.map(denial => String(denial.reason)).join("\n"),
      recoveryGuidance: [],
      coDenialSummary: null,
      nextAction: { kind: "repair-required", reason: "Produce the receipt with the producer command the refusal names. This refusal does not offer an override." },
    };
  }
  // C114 P0-4 (Codex C113 close blocker): hook-settings canonical-writer refusals are non-liftable; routing through HGO emitted verify-audit which failed with HGO-AUDIT-KEY when no prior override existed.
  if (codes.every(code => code === "PIPELINE-HOOKS-SETTINGS-REQUIRES-CANONICAL-WRITER")) {
    return {
      status: "non-liftable-recovery-required",
      code: "PIPELINE-HOOKS-SETTINGS-REQUIRES-CANONICAL-WRITER",
      cause: denials.map(denial => String(denial.reason)).join("\n"),
      recoveryGuidance: [],
      coDenialSummary: null,
      nextAction: {
        kind: "repair-required",
        reason: "Do not move, delete, or shell-edit .claude/settings.json. Use settings-allowlist-merge.mjs for approved permission changes; if .claude/settings.json is untracked from onboarding, commit it with git add -- .claude/settings.json and git commit (AI-Assisted: true / Dispatch: stage-0 (elephant)) instead of moving it. This refusal does not offer an override.",
      },
    };
  }
  if (!humanOnly && !diagnosticOnly) return null;
  return {
    status: "non-liftable-recovery-required",
    code: humanOnly ? "PO-DISCARD-HUMAN-ONLY" : codes[0],
    cause: denials.map(denial => String(denial.reason)).join("\n"),
    recoveryGuidance: [],
    coDenialSummary: null,
    nextAction: {
      kind: "repair-required",
      reason: humanOnly
        ? 'PO recovery: in your own terminal in the project directory, run node plugins/pipeline-core/scripts/pipeline-state.mjs discard-feature --by "<your name>" --reason "<why this feature is being abandoned>". Use your own name and reason; a signature or chat approval cannot delegate this action to the agent.'
        : "Correct the read command or target using the original diagnostic and its typed read-only retry actions, then retry. This refusal does not offer an override.",
    },
  };
}

export function lifecycleNotReadyRecovery(denials) {
  const lifecycleDenial = Array.isArray(denials)
    ? denials.find(({ reason }) => new RegExp(`\\b${LIFECYCLE_NOT_READY_CODE}\\b`, "u").test(String(reason)))
    : null;
  if (lifecycleDenial === null || lifecycleDenial === undefined) return null;
  return {
    status: "non-liftable-recovery-required",
    code: "HGO-NONOVERRIDABLE-LIFECYCLE-NOT-READY",
    cause: String(lifecycleDenial.reason).split(/\r?\n/u, 1)[0].slice(0, 500),
    recoveryGuidance: lifecycleRecoveryGuidance(lifecycleDenial),
    coDenialSummary: lifecycleCoDenialSummary(denials, lifecycleDenial),
    nextAction: {
      kind: "repair-required",
      reason: "Lifecycle readiness cannot be overridden. Technical repair is required before retrying; repeating the same inspection alone cannot change readiness.",
    },
  };
}

export function commandDisclosureFields(root, tool, toolInput, rawCommand) {
  let secretBearing = true;
  try {
    const probe = eligibility(root, tool, toolInput ?? {});
    secretBearing = probe.eligible === false && probe.code === "HGO-NONOVERRIDABLE-SECRET";
  } catch {}
  const safe = tool === "Bash" && !secretBearing;
  return { command: safe ? rawCommand : null, copyCommand: safe ? boundedOpaqueCopyCommand(rawCommand) : null };
}

export function decisionPreview({ toolName, toolInput, paths, commandClass, denials }) {
  const effect = commandClass === "local-plugin-install"
    ? {
      repository: "does not change the bound repository working tree, index, refs, or configuration",
      external: "adds exactly pipeline-core@agent-pipeline-local to the host Codex plugin registry; attested are this checkout's manifest identity and plugin-source tree digest AND, whenever the host marketplace registry names a local agent-pipeline-local root, that root's own marketplace.json plus EITHER that its plugins/pipeline-core entry is a symlink/junction that resolves back into exactly this checkout, OR that it is a real, non-symlinked directory copy whose own full content hash (bounded walk; a planted internal symlink or an oversized/hostile copy still refuses closed) exactly equals this checkout's plugin-source tree digest, so a repointed, mutated, or content-diverged external root refuses or invalidates this authorization; where the registry names no such root the external root stays unobserved and is NOT attested, and only this checkout's own manifest identity and plugin-source tree digest are",
      rollbackRecovery: "read back the native plugin registry; removal/restart remains a separately attended operator action",
      residualRisk: "the host-wide Codex plugin selection changes and existing sessions keep their already-loaded plugin until the attended refresh boundary",
    }
    : commandClass === "git-commit"
    ? {
      repository: "creates one local commit from the already staged index if Git and hooks succeed",
      external: "no external effect is expected from git commit",
      rollbackRecovery: "read back HEAD/tree/status; correct by a new commit or an explicitly reviewed revert, never infer commit success",
      residualRisk: "the commit may capture unintended staged bytes or invalidate candidate-bound evidence",
    }
    : new Set(["exact-in-root-patch", "exact-in-root-write", "pipeline-author-repair"]).has(commandClass)
      ? {
        repository: "changes only the listed in-root working-tree paths if the original tool succeeds",
        external: "no external effect is expected from the classified in-root file action",
        rollbackRecovery: "read back every listed path and repository status; repair with a reviewed inverse patch when needed",
        residualRisk: "the exact edit may violate project invariants or invalidate evidence that covered the prior bytes",
      }
      // ADR-0059 Decision 6: an out-of-root cross-repository target. Stated explicitly
      // rather than folded into the generic fallback below, because this class's honesty
      // requirement (Decision 6: "the identity model bounds what the override can prove,
      // not what a human may decide") is exactly that it must NOT read like an in-root
      // action -- HGO's physical-identity model (topology(), physicalRoot()) proves this
      // repository's own root/HEAD/tree/status, never the out-of-root target's.
      : commandClass === "cross-repository-target"
        ? {
          repository: "this repository's own working tree, index, refs and configuration are unaffected by the ATTESTATION itself; HGO's physical-identity model never inspects, and cannot attest, the identity, existence, or git status of a location outside this repository's own root",
          external: "the exact command or write reaches a target outside this repository's physical root; what it changes there is bounded only by the reviewed command/target below, never independently verified by this override",
          rollbackRecovery: "read back the out-of-root target directly, in its own context; this repository's own HEAD/tree/status readback proves nothing about it",
          residualRisk: "no symlink-safety walk runs on an out-of-root target the way safePath() runs for an in-root one, and no time-of-check/time-of-use guarantee holds between authorization and consumption for it; the capability still only ever admits the byte-identical command/write it was signed for, never a different one",
        }
        : {
          repository: "the exact command may change the bound repository preimage",
          external: "external effects are unknown for this exact command and must be treated as possible",
          rollbackRecovery: "use command-specific readback or reconciliation; never repeat an ambiguous effect",
          residualRisk: "the exact command may have effects not inferable by the guard adapter",
        };
  const preview = {
    action: actionPreview(toolName, toolInput, paths, commandClass),
    guardRationale: denialRationale(denials),
    alternatives: [
      {
        route: "normal-retry",
        status: "denied",
        evidenceSha256: sha(denialRationale(denials).map(({ guard, denialSha256 }) => ({ guard, denialSha256 }))),
      },
      {
        route: "narrower-typed-recovery",
        status: "not-returned-by-denying-guard",
        evidenceSha256: null,
      },
    ],
    expectedEffects: {
      repository: effect.repository,
      external: effect.external,
    },
    evidenceInvalidation: "all candidate-bound Verify, Security, Critic, preflight, or release evidence affected by the changed preimage must be rerun",
    rollbackRecovery: effect.rollbackRecovery,
    residualRisk: effect.residualRisk,
    postcondition: "retry the byte-identical original tool action, then run its ordinary effect readback; override admission is not operation success",
    poAuthority: "final-for-this-exact-project-policy-decision",
  };
  // ADR-0059 Decision 6, DoD item 3: state explicitly, in the persisted record a human
  // inspects before signing (this object is embedded verbatim in the request, plan, and
  // capability, and printed by `guard-human-override.mjs plan`/`prepare-authorization`),
  // what this exact class of override can and cannot bind -- never left as an implied
  // equivalence with an in-root capability.
  if (commandClass === "cross-repository-target") {
    preview.scopeAttestation = {
      schema: "pipeline.human-guard-override-scope-attestation.v1",
      proves: [
        "this repository's own physical root, HEAD, tree and working-tree status at authorization time -- identical to every other HGO class",
        "a human (chat mode: in-session attribution; signature mode: a genuine detached Ed25519 proof) reviewed and authorized this exact command or write, once",
        "the capability is bound to this exact command/tool-input digest and cannot be replayed for a different one, nor consumed twice",
      ],
      doesNotProve: [
        "the identity, existence, or git status of the out-of-root target",
        "that the out-of-root target is unchanged between authorization and consumption -- no symlink-safety walk runs there, unlike safePath()'s in-root walk",
        "that the out-of-root target is itself a git repository, or remains the one the human inspected",
      ],
    };
  }
  return preview;
}

function localAction(executable, argv, expected, { mutation = false } = {}) {
  return {
    executable,
    argv,
    mutation,
    requiresConfirmation: false,
    executionBoundary: "local-process",
    expected,
  };
}

// ---------------------------------------------------------------------------------
// Push recovery classification.
//
// The publication-executor route below is MAIN-ONLY by construction: its
// `--remote-name`/`--destination-ref` are the literal constants `origin` and
// `refs/heads/main`, and the denied command's own remote/destination were never read.
// Offering it as the recovery for EVERY denied push handed a session holding a valid,
// branch-bound push approval for `refs/heads/<feature>` the one route that contradicts
// its own signature -- and it was the only route ever shown, so the branch could not be
// pushed at all (observed 2026-08-10 on a feature branch whose approval verified).
//
// This classifier is deliberately PURE and LOCAL. guard-push.mjs owns the normative
// `parsePushBinding()`, but it is a hook with top-level side effects and must never be
// imported (see the import block). Nothing here decides admission -- it decides which
// sentence a denied session reads -- so it errs toward "I cannot tell" and never toward
// a guessed destination: a wrong hint costs a wasted human ceremony against a ref
// nobody meant to write.
// ---------------------------------------------------------------------------------
const PUSH_MAIN_REF = "refs/heads/main";

// `main`/`refs/heads/main` -- the same union guard-push.mjs's own attestedMainPublication()
// call site treats as main (an explicit destination, or a shorthand push whose source is
// main). Kept deliberately WIDE: anything main-ish keeps today's publication route.
const PUSH_MAIN_NAMES = new Set(["main", PUSH_MAIN_REF]);

// `pipeline-state.mjs approve-push --destination`'s own accepted grammar. A destination
// outside it (a bare branch name, a tag, a remote-tracking ref) cannot be handed to that
// ceremony, so it is reported as undetermined rather than qualified on the agent's behalf.
const PUSH_APPROVABLE_REF = /^refs\/heads\/[A-Za-z0-9._/-]{1,200}$/u;

const PUSH_SAFE_FLAGS = new Set([
  "--dry-run", "--porcelain", "--verbose", "-v", "--quiet", "-q",
  "--atomic", "--no-atomic", "--set-upstream", "-u",
]);

const PUSH_SHELL_WRAPPERS = new Set(["sh", "bash", "zsh", "dash", "sh.exe", "bash.exe"]);

function executableName(token) {
  return String(token).split(/[\\/]/u).pop().toLowerCase();
}

// C72 W2-E (C30): one plain `git [-C <path>] <read-only subcommand> ...` command, nothing composed, no `-c` (an alias could hide a push). A composed command keeps the push route, because it may carry one.
const READ_ONLY_GIT_SUBCOMMANDS = new Set(["rev-parse", "cat-file", "log", "show", "diff", "diff-tree", "grep", "ls-tree", "ls-files", "status", "describe", "rev-list", "merge-base", "show-ref", "for-each-ref", "blame", "name-rev", "shortlog"]);
function isPlainReadOnlyGit(command) {
  if (/&&|\|\||[;|\n\r`<>]|\$\(/u.test(stripQuotedSegments(command))) return false;
  const tokens = tokenizeArgv(command);
  if (tokens.length < 2 || !["git", "git.exe"].includes(executableName(tokens[0]))) return false;
  let index = 1;
  while (tokens[index] === "-C") index += 2;
  return READ_ONLY_GIT_SUBCOMMANDS.has(String(tokens[index] ?? "").toLowerCase());
}

/**
 * pushRecoveryTarget(command) -- which recovery a DENIED push should be pointed at.
 * Returns `{ kind: "main" }`, `{ kind: "branch", remote, destination }`, or
 * `{ kind: "undetermined" }`. Never throws, never spawns, never touches the filesystem.
 */
function pushRecoveryTarget(command, depth = 0) {
  const shape = stripQuotedSegments(command);
  // A bundle, substitution, expansion or glob means the effective argv is not the text
  // in front of us; guard-push.mjs refuses the same shapes outright.
  if (/&&|\|\||[;|\n\r`<>]|\$\(/u.test(shape) || /[$`*?[\]{}~]/u.test(shape)) {
    return { kind: "undetermined" };
  }
  const tokens = tokenizeArgv(command);
  if (tokens.length === 0) return { kind: "undetermined" };
  const head = executableName(tokens[0]);
  if (PUSH_SHELL_WRAPPERS.has(head)) {
    // `sh -c '<one push>'` carries its destination in exactly one argument; unwrap it once
    // so a wrapped main publication keeps the publication route it has today.
    return depth === 0 && tokens[1] === "-c" && tokens.length === 3
      ? pushRecoveryTarget(tokens[2], depth + 1)
      : { kind: "undetermined" };
  }
  if (head !== "git" && head !== "git.exe") return { kind: "undetermined" };
  let index = 1;
  if (tokens[index] === "-C") index += 2;
  if (tokens[index]?.toLowerCase() !== "push") return { kind: "undetermined" };
  index += 1;
  const positionals = [];
  for (; index < tokens.length; index++) {
    const token = tokens[index];
    if (PUSH_SAFE_FLAGS.has(token)) continue;
    // Any other option (`--force`, `--delete`, `--mirror`, ...) changes what the refspec
    // means; such a push is not approvable by the ordinary ceremony anyway.
    if (token.startsWith("-")) return { kind: "undetermined" };
    positionals.push(token);
  }
  if (positionals.length !== 2) return { kind: "undetermined" };
  const [remote, refspec] = positionals;
  const colon = refspec.indexOf(":");
  const source = colon === -1 ? refspec : refspec.slice(0, colon);
  const destination = colon === -1 ? null : refspec.slice(colon + 1);
  if (!remote || !source || source.startsWith("+")) return { kind: "undetermined" };
  if (destination === null) {
    return PUSH_MAIN_NAMES.has(source) ? { kind: "main" } : { kind: "undetermined" };
  }
  if (PUSH_MAIN_NAMES.has(destination)) return { kind: "main" };
  if (!PUSH_APPROVABLE_REF.test(destination) || destination.includes("..")) {
    return { kind: "undetermined" };
  }
  return { kind: "branch", remote, destination };
}

// Candidate 29 (Codex greenfield run 3, C6): a denied `node <...>/push-init.mjs ... --remote <r> --destination <ref>`
// is not a git push, so it fell through to the fixed MAIN publication route although push-init had frozen a feature
// branch as its destination; the session followed it and met PX-NON-FAST-FORWARD. The destination push-init names is
// taken unchanged: main keeps the publication route, an approvable branch gets the branch approval route for exactly
// that remote and ref, anything else is undetermined. Only one plain push-init invocation is read, nothing composed.
function pushInitRecoveryTarget(command) {
  const shape = stripQuotedSegments(command);
  if (/&&|\|\||[;|\n\r`<>]|\$\(/u.test(shape) || /[$`*?[\]{}~]/u.test(shape)) return null;
  const tokens = tokenizeArgv(command);
  if (tokens.length < 2 || !["node", "node.exe"].includes(executableName(tokens[0]))
    || executableName(tokens[1]) !== "push-init.mjs") return null;
  const value = (flag) => {
    const at = tokens.indexOf(flag, 2);
    return at > 0 && tokens.indexOf(flag, at + 1) === -1 && typeof tokens[at + 1] === "string" && !tokens[at + 1].startsWith("-")
      ? tokens[at + 1] : null;
  };
  const remote = value("--remote"), destination = value("--destination");
  if (remote === null || destination === null) return { kind: "undetermined" };
  if (PUSH_MAIN_NAMES.has(destination)) return { kind: "main" };
  if (!PUSH_APPROVABLE_REF.test(destination) || destination.includes("..")) return { kind: "undetermined" };
  return { kind: "branch", remote, destination };
}

// Antigravity greenfield 2026-11-08: a dispatch the agent could correct itself was sent to an "external operator". Only a set made up
// entirely of dispatch refusals qualifies; anything else keeps its existing route. The text is closed and carries nothing from the denial.
function dispatchCorrectionRequired(denials) {
  if (!Array.isArray(denials) || denials.length === 0) return null;
  const codes = denials.map((denial) => (String(denial?.guard) === "guard-dispatch.mjs"
    ? String(denial?.reason ?? "").match(/\b(?:DISPATCH|DBG-GENERATED)-[A-Z0-9-]+\b/u)?.[0] ?? null : null));
  if (codes.includes(null)) return null;
  return codes.some((code) => code.startsWith("DBG-GENERATED-"))
    ? "rebuild the briefing with dispatch-briefing.mjs build at the current commit and pass the file's text unchanged, including its final newline"
    : "correct the dispatch as the refusal above states and issue it again";
}

export function recoveryRoute(code, toolName, toolInput, paths = [], context = {}) {
  const { root = null, pluginRoot = null, repository = null } = context;
  const command = String(toolInput?.command ?? "");
  if (code === "HGO-NONOVERRIDABLE-SECRET") {
    return {
      status: "external-operator-required",
      code: "HGO-EXTERNAL-SENSITIVE-INPUT",
      nextAction: {
        kind: "external-operator",
        executionBoundary: "attended-external-terminal",
        invocation: "user-copy-only",
        action: {
          toolName,
          toolInputSha256: sha(toolInput),
          repositoryRoot: root,
        },
        reason: "the guarded input may contain sensitive bytes that cannot enter the override preview or durable request",
      },
    };
  }
  if (code === "HGO-NONOVERRIDABLE-PATH" || code === "HGO-NONOVERRIDABLE-CROSS-BOUNDARY") {
    const protectedTarget = paths.some(protectedPath)
      || /(?:pipeline-state\.json|pipeline\.ya?ml|guard-config\.json|settings(?:\.local)?\.json)/iu.test(command);
    return protectedTarget
      ? {
        status: "narrower-recovery-required",
        code: "HGO-NARROWER-WRITER-REQUIRED",
        nextAction: {
          kind: "typed-recovery",
          action: localAction(
            process.execPath,
            [join(pluginRoot, "scripts", "guard-human-override.mjs"), "verify-audit", "--repo", root],
            { schema: "pipeline.human-guard-override-audit-verification.v1", status: "valid" },
          ),
          after: "retry the exact original denial to obtain a fresh emergency plan or use its sanctioned writer",
        },
      }
      : {
        status: "external-operator-required",
        code: "HGO-EXTERNAL-PROJECT-BOUNDARY",
        nextAction: {
          kind: "external-operator",
          executionBoundary: "separate-session-rooted-at-exact-target",
          invocation: "user-copy-only",
          // NVA-W4-01B: by the time `code` reaches this branch, eligibility() has already
          // run its secret screen (it returns HGO-NONOVERRIDABLE-SECRET first, before ever
          // reaching HGO-NONOVERRIDABLE-PATH/CROSS-BOUNDARY) -- so a Bash command's literal
          // text is safe to disclose here exactly like commandDisclosureFields() in
          // codex-pretool-guard.mjs already does for its own class of denial. Non-Bash tools
          // (Edit/Write) have no `command` field at all; `toolInputSha256` above stays the
          // only disclosure for those, unchanged.
          action: {
            toolName,
            toolInputSha256: sha(toolInput),
            sourceRepositoryRoot: root,
            targetPaths: paths,
            ...(toolName === "Bash" && command.length > 0
              ? (() => {
                let copyCommand = null;
                try { copyCommand = boundedOpaqueCopyCommand(command); } catch { copyCommand = null; }
                return { command, copyCommand };
              })()
              : { command: null, copyCommand: null }),
          },
          reason: "the target is outside this project's physical authority boundary",
        },
      };
  }
  const ghAuthMutation = Array.isArray(context.denials)
    && context.denials.some((denial) => /\bDELIVERY-GH-AUTH-HOST-MUTATION\b/u.test(String(denial?.reason ?? "")));
  if (ghAuthMutation) {
    return {
      status: "external-operator-required",
      code: "HGO-EXTERNAL-GH-AUTH-REQUIRED",
      nextAction: {
        kind: "external-operator",
        executionBoundary: "attended-host-terminal",
        invocation: "user-copy-only",
        action: {
          toolName,
          toolInputSha256: sha(toolInput),
          repositoryRoot: root,
          ...(toolName === "Bash" && command.length > 0
            ? (() => {
              let copyCommand = null;
              try { copyCommand = boundedOpaqueCopyCommand(command); } catch { copyCommand = null; }
              return { command, copyCommand };
            })()
            : { command: null, copyCommand: null }),
        },
        reason: "mutating the host-wide GitHub CLI account state affects every session on this machine and must be run by the PO in an attended terminal",
      },
    };
  }
  // C72 W2-E (C30): commandIsGitPush answers "could this be a push" and is fail-closed on shapes it cannot read (braces of `^{tree}`, quotes); a plain read-only git command is no push, and the push recovery route is never printed for it.
  // C73 S8 (E3): commandIsGitPush is a fail-closed CANDIDATE test (a `$PWD` beside a git word, a prose heredoc that names push-init and guard-push). A candidate whose text holds no push verb
  // even once quotes and escapes are read through is no push: it never gets the "restate the push as one plain `git push`" route and falls to the generic one below.
  const deniedPushCommand = commandIsGitPush(command);
  if (!deniedPushCommand && Array.isArray(context.denials)) {
    const reasons = context.denials.map((denial) => String(denial?.reason ?? ""));
    if (reasons.some((reason) => /\bDELIVERY-UNSUPPORTED-PLATFORM-MERGE\b/u.test(reason))) {
      return {
        status: "narrower-recovery-required",
        code: "HGO-PR-MERGE-EXECUTOR-REQUIRED",
        nextAction: {
          kind: "typed-recovery",
          action: {
            toolName,
            toolInputSha256: sha(toolInput),
            requiredChange: "raw `gh pr merge` is blocked; authorize push+merge via `push-init.mjs --pr-merge` (or standalone `pr-merge-executor.mjs prepare`) and execute via `pr-merge-executor.mjs execute`",
            repositoryRoot: root,
          },
          limitation: "raw platform merge commands are never agent-overridable; only the closed pr-merge-executor with a signed PO binding (or chat-mode binding) may merge a PR",
        },
      };
    }
    if (reasons.some((reason) => /\bDELIVERY-(?:GH-UNCLASSIFIED|UNSUPPORTED-(?:ARTIFACT-HANDOFF|API-MUTATION|PR-RETARGET|CROSS-REPO)|PR-BINDING-INCOMPLETE)\b/u.test(reason))) {
      return {
        status: "narrower-recovery-required",
        code: "HGO-DELIVERY-GH-REFUSED",
        nextAction: {
          kind: "typed-recovery",
          action: {
            toolName,
            toolInputSha256: sha(toolInput),
            requiredChange: "use an admitted read-only `gh` command (e.g. `gh pr view|list|checks|diff`) or `gh pr create --head <branch> --base <branch>` instead of the refused `gh` invocation",
            repositoryRoot: root,
          },
          limitation: "unsupported or unclassified `gh` delivery shapes are not git pushes and cannot be recovered through a git publication executor",
        },
      };
    }
  }
  const pushVerbMissing = deniedPushCommand && !/(?:^|[^A-Za-z0-9_-])push(?:[^A-Za-z0-9_-]|$)/iu.test(command.replace(/[\\'"]/gu, ""));
  if (!pushVerbMissing && (code === "HGO-PUBLICATION-REQUIRED" || deniedPushCommand) && !isPlainReadOnlyGit(command)) {
    // Classify ONLY when the denied command is itself a push. A publication-authority
    // denial whose command is not a push at all (a release alias) never named a
    // destination, so there is nothing to read and the fixed publication route -- which
    // revalidates everything from scratch anyway -- stays exactly right for it.
    const target = deniedPushCommand ? pushRecoveryTarget(command) : (pushInitRecoveryTarget(command) ?? { kind: "not-a-push" });
    if (target.kind === "branch") {
      return {
        status: "narrower-recovery-required",
        code: "HGO-NARROWER-BRANCH-PUSH-APPROVAL-REQUIRED",
        nextAction: {
          kind: "typed-recovery",
          action: localAction(
            process.execPath,
            [
              join(pluginRoot, "scripts", "pipeline-state.mjs"),
              "approve-push",
              "--by", "<name>",
              "--remote", target.remote,
              "--destination", target.destination,
              "--proof-request", "<path>",
              "--proof-authority", "<path>",
              "--proof", "<path>",
            ],
            { effect: "records pushApproval.lastApproved for exactly this candidate commit, remote and destination ref" },
            { mutation: true },
          ),
          // Verbatim from guard-git.mjs's own GG-03 guidance: one ceremony, one wording,
          // whichever layer a session happens to meet it at.
          limitation: "A push approval that verifies for THIS commit, THIS remote and THIS destination ref lifts GG-03 with no token and no typed phrase. The push must write its destination out (`HEAD:refs/heads/<branch>`): an approval names a ref, and a command that names none cannot be matched against it.",
          after: "retry the byte-identical original push once the approval is recorded",
        },
      };
    }
    if (target.kind === "undetermined") {
      return {
        status: "narrower-recovery-required",
        code: "HGO-NARROWER-PUSH-DESTINATION-REQUIRED",
        nextAction: {
          kind: "typed-recovery",
          action: {
            toolName,
            toolInputSha256: sha(toolInput),
            requiredChange: "restate the push as one plain `git [-C <path>] push <remote> <source>:refs/heads/<branch>` so its destination ref is written out",
            repositoryRoot: root,
          },
          limitation: "the denied command's destination ref could not be determined from its own text, and no destination is assumed on its behalf: an approval names a ref, and a command that names none cannot be matched against it",
        },
      };
    }
    const preflightId = `guard-${sha(toolInput).slice(0, 24)}`;
    return {
      status: "narrower-recovery-required",
      code: "HGO-NARROWER-PUBLICATION-REQUIRED",
      nextAction: {
        kind: "typed-recovery",
        action: localAction(
          process.execPath,
          [
            join(pluginRoot, "scripts", "publication-executor.mjs"),
            "preflight",
            "--root", root,
            "--preflight-id", preflightId,
            "--candidate", repository?.head ?? "unavailable",
            "--remote-name", "origin",
            "--destination-ref", "refs/heads/main",
          ],
          { schema: "pipeline.publication-capability-preflight.v1", statuses: ["ready", "blocked"] },
        ),
        limitation: "the fixed productive publication route revalidates candidate, remote, destination, credentials, policy, and preimage; it never inherits raw push argv",
      },
    };
  }
  if (code === "HGO-NONOVERRIDABLE-WILDCARD") {
    return {
      status: "narrower-recovery-required",
      code: "HGO-NARROWER-EXACT-TARGET-REQUIRED",
      nextAction: {
        kind: "typed-recovery",
        action: {
          toolName,
          toolInputSha256: sha(toolInput),
          requiredChange: "replace every wildcard with one exact target",
          repositoryRoot: root,
        },
      },
    };
  }
  const dispatchCorrection = dispatchCorrectionRequired(context.denials);
  if (dispatchCorrection !== null) {
    return {
      status: "narrower-recovery-required",
      code: "HGO-DISPATCH-CORRECTION-REQUIRED",
      nextAction: {
        kind: "typed-recovery",
        action: { toolName, toolInputSha256: sha(toolInput), requiredChange: dispatchCorrection, repositoryRoot: root },
      },
    };
  }
  return {
    status: "external-operator-required",
    code: "HGO-EXTERNAL-ADAPTER-BOUNDARY",
    nextAction: {
      kind: "external-operator",
      executionBoundary: "attended-external-tool",
      invocation: "user-copy-only",
      action: {
        toolName,
        toolInputSha256: sha(toolInput),
        repositoryRoot: root,
      },
      reason: "the exact action class or target cannot be safely attested inside this guard adapter",
    },
  };
}

export function eligibility(root, toolName, toolInput, { selectedAuthorSourceRoot = null, platform = process.platform } = {}) {
  const paths = [];
  const serialized = canonical(toolInput);
  if (/(?:gh[pousr]_[A-Za-z0-9]{16,}|github_pat_[A-Za-z0-9_]{20,}|AKIA[0-9A-Z]{16}|-----BEGIN [A-Z ]*PRIVATE KEY-----|(?:token|password|secret)\s*[:=]\s*["']?[A-Za-z0-9+/_=-]{12,})/u.test(serialized)) {
    return { eligible: false, code: "HGO-NONOVERRIDABLE-SECRET", paths };
  }
  if (exactLocalPluginInstall(toolName, toolInput, root)) {
    return {
      eligible: true,
      mode: "global-plugin-install",
      sourceRoot: join(root, "plugins", "pipeline-core"),
      paths,
      commandClass: "local-plugin-install",
    };
  }
  if (new Set(["Edit", "Write"]).has(toolName)) {
    const classified = classifyPath(root, toolInput?.file_path);
    if (classified.kind === "refused") return { eligible: false, code: "HGO-NONOVERRIDABLE-CROSS-BOUNDARY", paths };
    if (classified.kind === "cross-boundary") return crossBoundaryEligible(paths, classified.target);
    const path = classified.path;
    if (hardBoundaryPath(path.relative)) return { eligible: false, code: "HGO-NONOVERRIDABLE-PATH", paths: [path.relative] };
    paths.push(path.relative);
    if (protectedPath(path.relative)) return {
      eligible: true,
      mode: "standard",
      sourceRoot: null,
      paths,
      commandClass: "writer-owned-project-policy-emergency",
    };
  } else if (toolName === "apply_patch") {
    const parsedResult = patchPaths(toolInput?.command);
    if (!parsedResult) {
      return { eligible: false, code: "HGO-NONOVERRIDABLE-GRAMMAR", paths };
    }
    const { paths: parsed, moveSources } = parsedResult;
    const crossBoundaryPaths = [];
    const refusedPaths = [];
    const hardBoundaryPaths = [];
    for (const candidate of parsed) {
      const classified = classifyPath(root, candidate);
      if (classified.kind === "refused") {
        refusedPaths.push(candidate);
        continue;
      }
      if (classified.kind === "cross-boundary") {
        crossBoundaryPaths.push(classified.target);
        continue;
      }
      const path = classified.path;
      if (hardBoundaryPath(path.relative)) {
        hardBoundaryPaths.push(path.relative);
        continue;
      }
      paths.push(path.relative);
    }
    const classifiedPaths = [...new Set([...paths, ...crossBoundaryPaths, ...refusedPaths, ...hardBoundaryPaths])].sort();
    if (refusedPaths.length > 0) {
      return { eligible: false, code: "HGO-NONOVERRIDABLE-CROSS-BOUNDARY", paths: classifiedPaths };
    }
    if (hardBoundaryPaths.length > 0) {
      return { eligible: false, code: "HGO-NONOVERRIDABLE-PATH", paths: classifiedPaths };
    }
    if (crossBoundaryPaths.length > 0) {
      // One capability belongs to one physical authority plane. A patch may span
      // several files in one external Git repository, but never mix in-root and
      // out-of-root targets or bind ledgers from multiple external repositories.
      const inRootTargets = paths.filter((p) => !moveSources.has(p));
      if (inRootTargets.length > 0) {
        return { eligible: false, code: "HGO-NONOVERRIDABLE-CROSS-BOUNDARY", paths: classifiedPaths };
      }
      const targetRoots = crossBoundaryPaths.map((target) => crossRepositoryTargetRoot(target));
      if (crossBoundaryPaths.length > 1
        && (targetRoots.some((targetRoot) => targetRoot === null) || new Set(targetRoots).size !== 1)) {
        return { eligible: false, code: "HGO-NONOVERRIDABLE-CROSS-BOUNDARY", paths: classifiedPaths };
      }
      return crossBoundaryEligible(crossBoundaryPaths.slice(1), crossBoundaryPaths[0]);
    }
    if (paths.some(protectedPath)) return {
      eligible: true,
      mode: "standard",
      sourceRoot: null,
      paths: [...new Set(paths)].sort(),
      commandClass: "writer-owned-project-policy-emergency",
    };
  } else if (toolName === "Bash") {
    const command = String(toolInput?.command ?? "");
    const parsed = parseGuardCommand(command, root);
    let writerOwnedProjectPolicy = false;
    if (/\bgit(?:\.exe)?\b[^\n]*\bpush\b/iu.test(command)) {
      return { eligible: false, code: "HGO-NONOVERRIDABLE-COMMAND", paths, commandClass: "raw-git-push" };
    }
    if (/(^|[\s=])(?:\*|\?)(?=$|\s)/u.test(command)) {
      return { eligible: false, code: "HGO-NONOVERRIDABLE-WILDCARD", paths, commandClass: "wildcard-command" };
    }
    if (parsed.parseStatus !== "accepted") {
      if (/(?:^|\s)\.\.(?:\s|$)|[\\/$`<>]/u.test(command)) {
        return { eligible: false, code: "HGO-NONOVERRIDABLE-GRAMMAR", paths };
      }
      return {
        eligible: true,
        mode: "standard",
        sourceRoot: null,
        paths,
        commandClass: "closed-shell-exact",
      };
    }
    for (const redirect of parsed.redirects) {
      if (redirect.target === "/dev/null" || redirect.target?.toLowerCase() === "nul") continue;
      const classified = classifyPath(root, redirect.target);
      // PO decision 2026-08-18 #7 (backlog/items/2026-08-12-cross-repository-redirect-
      // eligibility-does-not-consult-the-sensitive-path-boundary.md): a TOOL-BASED check
      // (an allowlist of permitted target types), not a broader path-content heuristic.
      // A Bash redirect target is never a "permitted target type" for the
      // cross-repository-target liftable class at all -- unlike an Edit/Write file_path,
      // an apply_patch path, or a `git -C`/`--work-tree`/`--git-dir` pointer argument
      // (each of which names a single, deliberate write/repository target the tool call
      // itself structurally identifies), a shell redirect's target is incidental output
      // plumbing that can point at ANY absolute path with no enumerable "sensitive"
      // pattern to check it against -- hardBoundaryPath()'s own pattern
      // (secrets/credentials/tokens/.git/.codex/.agent-pipeline) is deliberately scoped
      // to THIS project's internal sensitive paths and was never meant to, and cannot be
      // broadened to, enumerate every sensitive path on every OS (`/etc/passwd`,
      // `/etc/shadow`, ...). So an out-of-root redirect target is refused outright here,
      // exactly like a "refused" classifyPath() result -- never routed through
      // crossBoundaryEligible() -- regardless of whether the specific target matches
      // hardBoundaryPath()'s pattern. This narrows only the redirect-target loop; the
      // git pointer-argument and Edit/Write/apply_patch call sites below are unaffected,
      // since those ARE permitted target types for this eligible class.
      if (classified.kind === "refused" || classified.kind === "cross-boundary") {
        return { eligible: false, code: "HGO-NONOVERRIDABLE-CROSS-BOUNDARY", paths: [redirect.target] };
      }
      const path = classified.path;
      if (hardBoundaryPath(path.relative)) return { eligible: false, code: "HGO-NONOVERRIDABLE-PATH", paths: [path.relative] };
      paths.push(path.relative);
      if (protectedPath(path.relative)) writerOwnedProjectPolicy = true;
    }
    for (const segment of parsed.segments) {
      for (let index = 0; index < segment.argv.length; index += 1) {
        const token = segment.argv[index];
        if (token === "-C" || token === "--git-dir" || token === "--work-tree") {
          const candidate = segment.argv[index + 1];
          if (typeof candidate === "string") {
            const classified = classifyPath(root, candidate);
            if (classified.kind === "refused") return { eligible: false, code: "HGO-NONOVERRIDABLE-CROSS-BOUNDARY", paths: [candidate] };
            if (classified.kind === "cross-boundary") return crossBoundaryEligible(paths, classified.target);
            paths.push(classified.path.relative);
          }
          index += 1;
          continue;
        }
        const assignedPath = token.match(/^--(?:git-dir|work-tree)=(.+)$/u)?.[1];
        if (assignedPath !== undefined) {
          const classified = classifyPath(root, assignedPath);
          if (classified.kind === "refused") return { eligible: false, code: "HGO-NONOVERRIDABLE-CROSS-BOUNDARY", paths: [assignedPath] };
          if (classified.kind === "cross-boundary") return crossBoundaryEligible(paths, classified.target);
          paths.push(classified.path.relative);
          continue;
        }
        // NVA-HGOFIX-2: this rewrite is a WIN32-ONLY concern (see separatorNormalized()
        // above) -- unconditionally applying it on POSIX could misclassify a legitimate
        // in-root token whose name merely contains a backslash as a hard-boundary/protected
        // path (fail-closed), never a security hole, but still an undisclosed behavior change.
        const normalizedToken = platform === "win32" ? token.replace(/\\/gu, "/") : token;
        if (!token.startsWith("-") && hardBoundaryPath(normalizedToken)) {
          return { eligible: false, code: "HGO-NONOVERRIDABLE-PATH", paths: [normalizedToken] };
        }
        if (!token.startsWith("-") && protectedPath(normalizedToken)) {
          writerOwnedProjectPolicy = true;
          paths.push(normalizedToken);
          continue;
        }
        if (isAbsolute(token) || token === ".." || token.startsWith("../") || token.includes("/../")) {
          const classified = classifyPath(root, token);
          if (classified.kind === "refused") return { eligible: false, code: "HGO-NONOVERRIDABLE-CROSS-BOUNDARY", paths: [token] };
          if (classified.kind === "cross-boundary") return crossBoundaryEligible(paths, classified.target);
          const path = classified.path;
          if (hardBoundaryPath(path.relative)) return { eligible: false, code: "HGO-NONOVERRIDABLE-PATH", paths: [path.relative] };
          paths.push(path.relative);
          if (protectedPath(path.relative)) writerOwnedProjectPolicy = true;
        }
      }
    }
    if (parsed.segments.length !== 1 || parsed.operators.length !== 0 || parsed.redirects.length !== 0) {
      return {
        eligible: true,
        mode: "standard",
        sourceRoot: null,
        paths: [...new Set(paths)].sort(),
        commandClass: writerOwnedProjectPolicy
          ? "writer-owned-project-policy-emergency"
          : "closed-shell-exact",
      };
    }
    const segment = parsed.segments[0];
    const normalizedExecutable = segment.executable.toLowerCase().replace(/\.exe$/u, "");
    if (normalizedExecutable === "node" && segment.argv.length === 2 && segment.argv[0] === "--check") {
      const classified = classifyPath(root, segment.argv[1]);
      if (classified.kind === "refused") return { eligible: false, code: "HGO-NONOVERRIDABLE-CROSS-BOUNDARY", paths: [segment.argv[1]] };
      if (classified.kind === "cross-boundary") return crossBoundaryEligible(paths, classified.target);
      const path = classified.path;
      if (hardBoundaryPath(path.relative)) return { eligible: false, code: "HGO-NONOVERRIDABLE-PATH", paths: [path.relative] };
      paths.push(path.relative);
      if (protectedPath(path.relative)) writerOwnedProjectPolicy = true;
    }
    const subcommand = exactGitSubcommand(parsed);
    // C64: pre-commit commit-scope overrides bind toolInput.pipelineCommitScope.protectedPaths
    // alongside `command: "git commit"`. Validate every declared path fail-closed and surface it in
    // eligiblePaths so disclosure cards, GS-1 sign-intent exemption (C61), and Layer-1 integrity
    // read the real protected paths instead of [].
    if (subcommand === "commit"
      && toolInput?.pipelineCommitScope?.schema === "pipeline.pre-commit-protected-scope.v1"
      && Array.isArray(toolInput.pipelineCommitScope.protectedPaths)) {
      for (const candidate of toolInput.pipelineCommitScope.protectedPaths) {
        if (typeof candidate !== "string" || candidate.trim() === "") {
          return { eligible: false, code: "HGO-NONOVERRIDABLE-GRAMMAR", paths };
        }
        const classified = classifyPath(root, candidate);
        if (classified.kind === "refused" || classified.kind === "cross-boundary") {
          return { eligible: false, code: "HGO-NONOVERRIDABLE-CROSS-BOUNDARY", paths: [candidate] };
        }
        const path = classified.path;
        if (hardBoundaryPath(path.relative)) {
          return { eligible: false, code: "HGO-NONOVERRIDABLE-PATH", paths: [path.relative] };
        }
        paths.push(path.relative);
      }
    }
    return {
      eligible: true,
      mode: "standard",
      sourceRoot: null,
      paths: [...new Set(paths)].sort(),
      commandClass: writerOwnedProjectPolicy
        ? "writer-owned-project-policy-emergency"
        : subcommand === null ? "exact-command" : `git-${subcommand}`,
    };
  } else {
    return { eligible: false, code: "HGO-NONOVERRIDABLE-TOOL", paths };
  }
  const uniquePaths = [...new Set(paths)].sort();
  const pipelinePaths = uniquePaths.filter(pipelineSourcePath);
  if (pipelinePaths.length > 0) {
    if (pipelinePaths.length !== uniquePaths.length) {
      return { eligible: false, code: "HGO-NONOVERRIDABLE-CROSS-BOUNDARY", paths: uniquePaths };
    }
    if (selectedAuthorSourceRoot === null) {
      return {
        eligible: false,
        code: "HGO-AUTHOR-ROOT-REQUIRED",
        authorCandidate: true,
        paths: uniquePaths,
        candidateSourceRoot: join(root, "plugins", "pipeline-core"),
      };
    }
    const sourceRoot = authorEligiblePaths(root, uniquePaths, selectedAuthorSourceRoot);
    if (sourceRoot === null) return { eligible: false, code: "HGO-AUTHOR-ROOT-MISMATCH" };
    return { eligible: true, mode: "pipeline-author-repair", sourceRoot, paths: uniquePaths };
  }
  if (selectedAuthorSourceRoot !== null) return { eligible: false, code: "HGO-AUTHOR-SCOPE-MISMATCH" };
  return {
    eligible: true,
    mode: "standard",
    sourceRoot: null,
    paths: uniquePaths,
    commandClass: toolName === "apply_patch" ? "exact-in-root-patch" : "exact-in-root-write",
  };
}

export function nativeRepositoryMatches(bound, observed) {
  const withoutStatus = value => Object.fromEntries(Object.entries(value).filter(([key]) => key !== "statusSha256"));
  return canonical(withoutStatus(bound)) === canonical(withoutStatus(observed));
}

export function requestPath(paths, digest) {
  if (!SHA256.test(digest)) fail("HGO-DIGEST", "request digest is invalid");
  return join(paths.requests, `${digest}.json`);
}

export function capabilityPath(paths, digest) {
  if (!SHA256.test(digest)) fail("HGO-DIGEST", "plan digest is invalid");
  return join(paths.capabilities, `${digest}.json`);
}

export function planPath(paths, requestSha256, authorSourceRoot) {
  if (!SHA256.test(requestSha256)) fail("HGO-DIGEST", "request digest is invalid");
  return join(paths.plans, `${sha({ requestSha256, authorSourceRoot })}.json`);
}

/** The identical check `request` expiry gets at plan first-creation (design doc §1.4 step 1, :1520) and at refreeze (step 6). */
export function assertRequestNotExpired(request, repo, nowMs, refreeze = null) {
  if (request.root !== repo.root) {
    fail("HGO-REQUEST-ROOT-MISMATCH", "override request belongs to a different repository");
  }
  if (new Date(request.expiresAt).getTime() <= nowMs) {
    fail("HGO-EXPIRED", `override request expired${refreeze === null ? "" : refreezeInstruction(refreeze)}`);
  }
}

/** C72 W1-E2 (B8): the exact refreeze command an expired window is recovered with; the expired signed window itself is never reused, a fresh signature is still required. */
export function refreezeInstruction({ scriptPath, root, requestSha256 }) {
  return `; refreeze it with this exact command (a new 30-minute window; a fresh signature is still required): ${process.execPath} ${scriptPath} refreeze-plan --repo ${root} --request-sha256 ${requestSha256}`;
}

export function procStart(pid) {
  const text = readFileSync(`/proc/${pid}/stat`, "utf8");
  const close = text.lastIndexOf(")");
  if (close < 0) throw new Error("invalid proc stat");
  const fields = text.slice(close + 2).trim().split(/\s+/u);
  if (fields.length < 20 || !/^[0-9]+$/u.test(fields[19])) throw new Error("invalid proc start");
  return fields[19];
}

export const AUDIT_LOCK_RECOVERY_FILE = /^\.git\/agent-pipeline\/human-guard-overrides\/(?!\.{1,2}$)[A-Za-z0-9._-]{1,64}$/u;
