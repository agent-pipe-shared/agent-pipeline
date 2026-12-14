// SPDX-License-Identifier: SUL-1.0
// Guard module "guard-git-support" (layer 0), split out of guard-git.mjs; declarations moved verbatim (s2-guard-split-plan.md).

import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { stripQuotedSegments, tokenizeArgv } from "../lib/git-cmd.mjs";
import { isSuccessfulSpawn } from "../lib/successful-spawn.mjs";
import { UNION_BLOCKERS, RAW_BLOCKERS, PRENORM_BLOCKERS } from "./git-dangerous-policy.mjs";
import { RECURSIVE_DELETE_RULE_ID } from "./recursive-delete-policy.mjs";
import { msysToWindows, sameNativePath } from "../lib/path-spelling.mjs";
import { namedSshIdentityRefusal } from "./guard-push-part-1.mjs";

// The plugin root this guard is itself running from -- same self-location resolution
// guard-lifecycle-ready.mjs / guard-human-override.mjs already use (`resolve(dirname(
// fileURLToPath(import.meta.url)), "..")`), reused rather than a second mechanism, so a
// path this hook prints resolves inside a consumer's installed plugin, never a path
// that exists only in this repository's own source checkout (backlog: 2026-08-08-
// shipped-artifacts-assume-the-pipelines-own-repository.md).
const PLUGIN_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/**
 * Runnable reference to pipeline-state.mjs under the plugin actually enforcing this
 * guard. Degrades to a locate-it hint (never a broken path or an empty string) if the
 * script cannot be found under PLUGIN_ROOT.
 */
function pipelineStateScriptRef() {
  const script = join(PLUGIN_ROOT, "scripts", "pipeline-state.mjs");
  return existsSync(script)
    ? script
    : "pipeline-state.mjs (locate it under your installed pipeline-core plugin's scripts directory)";
}

const PHOENIX_OVERRIDE_REFERENCE_SCHEMA = "pipeline.git-override-authority-reference.v1";

// ---- union deny rules (provenance per rule; matched against `normalizedC`) ----------
/** @type {Array<{id: string, re: RegExp, why: string, origin: string}>} */

// ---- raw-string high-risk rules (quote-evasion hardening) ---
// A deliberate, narrow addition alongside the QUOTE-STRIPPING invariant above (which
// stays the general, accepted trade-off): matched against `rawForQuoteRules` (the RAW,
// non-quote-stripped, non-global-opt-normalized command, arming prefix excluded — see
// below) so a small high-risk list of quoted destructive forms is caught without a full
// engine revamp. Same shape/contract as UNION_BLOCKERS (id/re/why/origin), evaluated in
// the same matched-loop, so override/ledger semantics apply unchanged.
/** @type {Array<{id: string, re: RegExp, why: string, origin: string}>} */

// ---- pre-normalization deny rules (matched against `c` — BEFORE normalizeGlobalGitOptions;
// hook-bypass enforcement, 2026-07-09) -----------------------------------
// `c` is quote-stripped (protects prose mentions, same as UNION_BLOCKERS) but NOT
// global-opt-normalized. This is the ONLY bucket with both properties, and GG-19 needs
// exactly that combination:
//   - normalizedC is wrong: normalizeGlobalGitOptions() strips the `-c <arg>` token
//     itself (lib/git-cmd.mjs GIT_GLOBAL_OPT_SPACE_ARG) BEFORE normalizedC is built —
//     matching against normalizedC would mean the guard never sees the `-c
//     core.hooksPath=...` form it exists to catch.
//   - rawForQuoteRules is wrong: that string is NOT quote-stripped, so a commit message
//     or a doc that literally mentions "core.hooksPath" in prose would self-block a
//     session with no human present to run the override.
/** @type {Array<{id: string, re: RegExp, why: string, origin: string}>} */

// ---- per-project extra denies (config, not fork) ----------------------------------
const BASH_ARM_RE = /^PIPELINE_GUARD_OVERRIDE=(?:'([^']*)'|"([^"]*)"|(\S+))\s+([\s\S]*)$/;

const PS_ARM_RE = /^\$env:PIPELINE_GUARD_OVERRIDE\s*=\s*(?:'([^']*)'|"([^"]*)")\s*;\s*([\s\S]*)$/i;

export const warnings = [];

/** @type {Array<{id: string, re: RegExp, why: string, origin: string}>} */
export const EXTRA_BLOCKERS = [];

export const KNOWN_RULE_IDS = new Set([
  ...UNION_BLOCKERS.map((r) => r.id),
  ...RAW_BLOCKERS.map((r) => r.id),
  ...PRENORM_BLOCKERS.map((r) => r.id),
  ...EXTRA_BLOCKERS.map((r) => r.id),
  RECURSIVE_DELETE_RULE_ID,
]);

// ---- override mechanism: arming parse ------------------------------------------------
// Accepted grammar (normative): parsed from the RAW command, before quote-
// stripping — the reason segment may contain spaces (bash quoted / PowerShell quoted).

export function parseInlineArming(rawCmd) {
  const bash = rawCmd.match(BASH_ARM_RE);
  if (bash) return { value: bash[1] ?? bash[2] ?? bash[3] ?? "", remainder: bash[4] ?? "" };
  const ps = rawCmd.match(PS_ARM_RE);
  if (ps) return { value: ps[1] ?? ps[2] ?? "", remainder: ps[3] ?? "" };
  return null;
}

/** Split "<rule>|<token>|<reason>" on the FIRST TWO "|" — reason may itself contain "|". */
export function splitOverrideValue(value) {
  const firstPipe = value.indexOf("|");
  if (firstPipe === -1) return null;
  const secondPipe = value.indexOf("|", firstPipe + 1);
  if (secondPipe === -1) return null;
  return {
    rule: value.slice(0, firstPipe),
    token: value.slice(firstPipe + 1, secondPipe),
    reason: value.slice(secondPipe + 1),
  };
}

export const notices = [];

// ---- override mechanism: consumption ledger -------------------------------------------
export function sha256(value) {
  return createHash("sha256").update(value).digest("hex");
}

export function overrideTarget(gCtx) {
  let coordinator;
  try { coordinator = realpathSync(gCtx.projDir); } catch { return { ok: false }; }
  const roots = new Set([coordinator]);
  // An override ledger may be written only when every git invocation is bound to
  // the coordinator's one physical project root. `-C` can be confirmed with a
  // realpath comparison below. `--git-dir` and `--work-tree` can each select a
  // different repository/worktree without a safe root proof in this hook, so an
  // armed override rejects them before either consumption lookup or append.
  // GIT_DIR/GIT_WORK_TREE have the same target-selection power even when passed
  // through a shell assignment or env wrapper, so they are rejected as well.
  // (Detection intentionally covers both --option=value and --option <value>.)
  const targetCommand = gCtx.inArm?.remainder ?? gCtx.commandText;
  if (/(?:^|[\s;&|])(?:GIT_DIR|GIT_WORK_TREE)\s*=|\$env:(?:GIT_DIR|GIT_WORK_TREE)\s*=/iu.test(targetCommand)) return { ok: false };
  for (const segment of targetCommand.split(/[;&|]+/u)) {
    if (!/\bgit\b/u.test(segment)) continue;
    const gitIndex = segment.search(/\bgit\b/u);
    const gitTail = segment.slice(gitIndex + 3);
    if (/(?:^|\s)--(?:git-dir|work-tree)(?:\s|=|$)/u.test(gitTail)) return { ok: false };
    for (const match of segment.matchAll(/(?:^|\s)-C\s+((?:"[^"]*"|'[^']*'|[^\s;&|])+)/gu)) {
      const raw = match[1];
      const value = (raw.startsWith("\"") && raw.endsWith("\"")) || (raw.startsWith("'") && raw.endsWith("'")) ? raw.slice(1, -1) : raw;
      // C20 separator sweep: a native spelling of the coordinator root (MSYS, drive-letter case) is that root.
      const physical = process.platform === "win32" ? msysToWindows(value) : value;
      try {
        const real = realpathSync(resolve(coordinator, physical));
        roots.add(sameNativePath(real, coordinator) ? coordinator : real);
      } catch { return { ok: false }; }
    }
  }
  if (roots.size !== 1 || !roots.has(coordinator)) return { ok: false };
  return { ok: true, root: coordinator, sha256: sha256(coordinator) };
}

// D56 (2): the ledger lives under the target repository's common Git directory and leaves the tracked
// tree. A tree ledger an older build left is read first, so its consumed tokens stay consumed; a root
// without Git keeps the tree path resolved above. Resolved once per root and hook run.
export const ledgers = new Map();

// ---- override mechanism: what an arming is bound to, and how long it lives -------------
// R2 of specs/sprint-nova-epic/implementation/one-approval-all-layers-design.md. The token
// used to be spent by the MATCH — before anything downstream had decided whether the
// command would run at all — so a harness refusal or a remote's own ruleset burned an
// authorization the human had already given (measured twice in the v0.5.3 release). The
// ledger entry now records WHAT was authorized (`commandSha256`, `candidateCommit`) and how
// long the arming lives (`expiresAt`); a re-presentation that reproduces all of it exactly
// is admitted again and appended as a `retry`, so the audit trail gains detail rather than
// losing it. Everything that differs — a different command, a moved HEAD, an expired
// arming, another physical target — needs a fresh token exactly as before, and so does
// every entry written before this change (they carry no `commandSha256`, so they can never
// satisfy the retry test: a pre-existing ledger does not become re-usable).
export const OVERRIDE_ARMING_TTL_DEFAULT_SECONDS = 3600;

/** One git object id read out of the confirmed physical target, or null. Never throws. */
function gitObjectId(root, args) {
  try {
    const result = spawnSync("git", ["-C", root, ...args], { encoding: "utf8", shell: false, timeout: 5000 });
    if (!isSuccessfulSpawn(result)) return null;
    const value = String(result.stdout ?? "").trim();
    return /^[0-9a-f]{40,64}$/.test(value) ? value : null;
  } catch {
    return null;
  }
}

export function observedCandidateCommit(target) {
  return gitObjectId(target.root, ["rev-parse", "--verify", "--end-of-options", "HEAD"]);
}

/**
 * May an arming that is already in the ledger be presented again?
 *
 * Stricter than the design's letter in exactly one place, stated so nobody reads it as an
 * oversight: an UNOBSERVABLE candidate (no repository, no git, an unreadable HEAD → `null`)
 * never admits a retry, although two nulls are trivially "identical". "The same authorized
 * act" is an argument ABOUT a candidate; where there is none to compare, the one-time rule
 * stands unchanged.
 */
export function admitsRetry(prior, { commandSha256, candidateCommit, target, nowMs }) {
  if (!prior || typeof prior.commandSha256 !== "string" || prior.commandSha256 !== commandSha256) return false;
  if (typeof candidateCommit !== "string" || prior.candidateCommit !== candidateCommit) return false;
  if (prior.targetSha256 !== target.sha256) return false;
  const expiresAtMs = Date.parse(prior.expiresAt ?? "");
  return Number.isFinite(expiresAtMs) && nowMs < expiresAtMs;
}

// ---- GG-03: a verified push signature IS the confirmation ------------------------------
// R1 of the same design, under ADR-0061 Decision 0. `OVERRIDE GG-03` after a verified,
// per-commit, per-destination Ed25519 approval for `kind: push` prevents no agent behaviour
// the signature does not already prevent: the signature names the commit AND the
// destination ref, cannot be produced by the agent, and is verified against an anchor
// committed at gate strength. The typed phrase only asks the human to decide again.
//
// Scope, deliberately narrow:
//   - GG-03 must be the ONLY matching rule. A `--force`/`+refspec`/`--no-verify` push
//     carrying a perfectly valid approval still blocks on ITS rule — the "every matching
//     rule must be the single admitted rule" invariant is untouched.
//   - No arming may be present. An armed (or malformed) `PIPELINE_GUARD_OVERRIDE` keeps
//     today's token route exactly as it is; the two mechanisms never interleave.
//   - The command must be one plain `git [-C <same root>] push <remote> <src>:<dst>`. A
//     deletion (`--delete main`, `:main`) or an implicit destination cannot be matched
//     against an attestation, because an approval names a ref and guessing one is how a
//     verifier turns into a rubber stamp. The denial now says so instead of leaving the
//     operator to infer it.
// Failure of ANY kind — unparseable command, unconfirmed target, unreadable candidate,
// unreadable State, absent anchor, unwritable ledger, a throw — leaves the refusal exactly
// as it was. There is no path here that converts an error into an allow.
const PUSH_SAFE_FLAGS = new Set([
  "--dry-run", "--porcelain", "--verbose", "-v", "--quiet", "-q", "--atomic", "--no-atomic",
  "--set-upstream", "-u",
]);

export const SIGNED_ROUTE_HINT =
  "A push approval that verifies for THIS commit, THIS remote and THIS destination ref lifts GG-03 with no token and no " +
  `typed phrase (record one: node ${pipelineStateScriptRef()} approve-push --by <name> --remote <remote> ` +
  "--destination <full-ref> --proof-request <path> --proof-authority <path> --proof <path>). The push must write its " +
  "destination out (`HEAD:refs/heads/<branch>`): an approval names a ref, and a command that names none cannot be matched against it.";

function parseAttestablePush(rawCmd) {
  let single = false;
  let double = false;
  let escaped = false;
  for (const ch of rawCmd) {
    if (escaped) { escaped = false; continue; }
    if (ch === "\\" && !single) { escaped = true; continue; }
    if (!single && (ch === "$" || ch === "`" || "*?[]{}~".includes(ch))) {
      return { ok: false, reason: "the command contains shell expansion or glob syntax" };
    }
    if (ch === "'" && !double) single = !single;
    else if (ch === '"' && !single) double = !double;
  }
  if (single || double || escaped) return { ok: false, reason: "the command's quoting is incomplete or ambiguous" };
  if (/&&|\|\||[;|\n\r`<>]|\$\(/.test(stripQuotedSegments(rawCmd))) {
    return { ok: false, reason: "the push must be a standalone command (no shell bundle, pipe, redirection or substitution)" };
  }
  const tokens = tokenizeArgv(rawCmd);
  if (tokens[0]?.toLowerCase() !== "git") return { ok: false, reason: "the command is not a bare `git` invocation" };
  let i = 1;
  // A `-C <path>` is tolerated here ONLY because overrideTarget() proves separately that
  // every git invocation in the command names the one coordinator root; any other global
  // repository override is refused below with the rest of the option surface.
  // C75 M3 (R-20): ONE `-c core.sshCommand=<value>` may sit beside `-C`, in either order (the loop shape of guard-push `parsePushBinding`). It is only parsed here;
  // admitSignedPush admits the push only when the value is the identity recorded for the remote. Every other `-c`, a second one, `--config-env` and a prefix assignment stay refused.
  let sawC = false;
  let sshCommand;
  for (;;) {
    if (tokens[i] === "-C" && !sawC) {
      sawC = true;
      i += 2;
    } else if (tokens[i] === "-c" && sshCommand === undefined && tokens[i + 1]?.startsWith("core.sshCommand=")) {
      sshCommand = tokens[i + 1].slice("core.sshCommand=".length);
      i += 2;
    } else break;
  }
  if (tokens[i]?.toLowerCase() !== "push") {
    return { ok: false, reason: "only `git [-C <path>] [-c core.sshCommand=<recorded identity>] push` can be matched against an approval" };
  }
  i += 1;
  const positionals = [];
  for (; i < tokens.length; i += 1) {
    const token = tokens[i];
    if (PUSH_SAFE_FLAGS.has(token)) continue;
    if (token.startsWith("-")) return { ok: false, reason: "the push carries an option that cannot be bound to one source commit" };
    positionals.push(token);
  }
  if (positionals.length !== 2) {
    return { ok: false, reason: "the push must name exactly one remote and exactly one explicit `<source>:<destination>` refspec" };
  }
  const [remote, refspec] = positionals;
  const colon = refspec.indexOf(":");
  if (colon === -1) return { ok: false, reason: "the push does not write out its destination ref" };
  const source = refspec.slice(0, colon);
  const destination = refspec.slice(colon + 1);
  if (!remote || !source || !destination || source.startsWith("+")) {
    return { ok: false, reason: "the refspec is deleting, forced, or source-ambiguous" };
  }
  return { ok: true, remote, source, destination, ...(sshCommand === undefined ? {} : { sshCommand }) };
}

export async function admitSignedPush(gCtx) {
  const binding = parseAttestablePush(gCtx.commandText);
  if (!binding.ok) {
    return { admitted: false, note: `Signed-approval route: not applicable — ${binding.reason}. ${gCtx.routeHint}` };
  }
  const target = overrideTarget(gCtx);
  if (!target.ok) {
    return {
      admitted: false,
      note: `Signed-approval route: not applicable — command target and audit target are not one confirmed physical project. ${gCtx.routeHint}`,
    };
  }
  // C75 M3 (R-20): a push that names its SSH identity is admitted only when guard-push's own identity check passes for it: the value is byte for byte the identity
  // recorded for this remote, no GIT_SSH/GIT_SSH_COMMAND in the adapter's env, no anonymous-public calibration.
  if (binding.sshCommand !== undefined) {
    const refusal = namedSshIdentityRefusal({ remote: binding.remote, projectDir: target.root, sshCommand: binding.sshCommand }, { env: gCtx.env });
    if (refusal !== null) {
      return { admitted: false, note: `Signed-approval route: refused (${refusal.code}) — ${refusal.reason} ${refusal.repair}` };
    }
  }
  const commit = gitObjectId(target.root, ["rev-parse", "--verify", "--end-of-options", `${binding.source}^{commit}`]);
  const tree = commit === null ? null : gitObjectId(target.root, ["rev-parse", "--verify", "--end-of-options", `${commit}^{tree}`]);
  if (commit === null || tree === null) {
    return { admitted: false, note: `Signed-approval route: refused (PUSH-PROOF-CANDIDATE-UNRESOLVED). ${gCtx.routeHint}` };
  }
  let state;
  try {
    state = JSON.parse(readFileSync(join(gCtx.projDir, gCtx.stateRel), "utf8"));
  } catch {
    return { admitted: false, note: `Signed-approval route: refused (PUSH-PROOF-STATE-UNREADABLE). ${gCtx.routeHint}` };
  }
  // Loaded lazily: this module chain (policy reader, request digests, Ed25519 verifier) is
  // needed by roughly no Bash call at all, and this hook runs on every one of them.
  const { authorizeRecordedChatPush, authorizeRecordedPush } = await import("../lib/critical-action-authorization.mjs");
  // C72b R4: past the adapter's budget nothing is authorized or appended (the caller returns without judging).
  if (gCtx.signal?.aborted) return { admitted: false, note: "Signed-approval route: not applied — the guard's budget ran out." };
  const chat = authorizeRecordedChatPush({
    ...gCtx.dirPair,
    state,
    candidate: { commit, tree },
    remote: binding.remote,
    destination: binding.destination,
  });
  if (chat.authorized === true) {
    const appended = gCtx.appendFn({
      ts: new Date().toISOString(),
      rule: "GG-03",
      route: "chat-push-approval",
      reason: "a verified chat push approval for this candidate, remote and destination ref",
      commandSha256: sha256(gCtx.commandText),
      candidateCommit: commit,
      status: "authorized",
      keyReference: "chat-attributed-unattested",
      forCommit: commit,
      destination: binding.destination,
      targetSha256: target.sha256,
    }, target);
    if (!appended) {
      return {
        admitted: false,
        note: `Signed-approval route: NOT applied — the audit ledger (${gCtx.labelFn()}) could not be written, so the `
          + "verified chat approval is not acted on (fail-closed, exactly like an override without an audit record).",
      };
    }
    return { admitted: true, keyReference: "chat-attributed-unattested", forCommit: commit, destination: binding.destination };
  }
  const verdict = authorizeRecordedPush({
    ...gCtx.dirPair, // the governed session root IS the confirmed target here
    state,
    candidate: { commit, tree },
    remote: binding.remote,
    destination: binding.destination,
    now: new Date().toISOString(),
  });
  if (verdict.authorized !== true) {
    return { admitted: false, note: `Signed-approval route: refused (${verdict.code}). ${gCtx.routeHint}` };
  }
  // The authorization this admission relied on, in the same ledger as every override — with
  // the raw command deliberately reduced to its digest. `remote` is any positional the
  // command supplied and can be a credential-bearing URL (SEC-01, and the reason guard-push
  // refuses to echo it either); the audit question here is "which approval did I believe",
  // which the fields below answer without transporting the operand.
  const appended = gCtx.appendFn({
    ts: new Date().toISOString(),
    rule: "GG-03",
    route: "signed-push-approval",
    reason: "a verified human push approval for this candidate, remote and destination ref",
    commandSha256: sha256(gCtx.commandText),
    candidateCommit: commit,
    status: "authorized",
    keyReference: verdict.keyReference,
    forCommit: commit,
    destination: binding.destination,
    targetSha256: target.sha256,
  }, target);
  if (!appended) {
    return {
      admitted: false,
      note: `Signed-approval route: NOT applied — the audit ledger (${gCtx.labelFn()}) could not be written, so the ` +
        "verified approval is not acted on (fail-closed, exactly like an override without an audit record).",
    };
  }
  return { admitted: true, keyReference: verdict.keyReference, forCommit: commit, destination: binding.destination };
}

// ---- override mechanism: Phoenix canonical human authority ----------------------------
// Restored from 998a609 (dropped wholesale by the 0.5.2 integration merge 75b8361). In a
// Phoenix-governed repository an agent-invented one-time token is NOT authority: the
// override additionally requires a checkpoint-bound canonical human-governance decision,
// scoped to this exact repository, candidate, rule and guard artifact digest, and it is
// consumed in the append-only human stream. This ADDS a requirement on top of the local
// consumption ledger below — it must FALL THROUGH to that ledger's per-command binding,
// retry admission and TTL rather than exiting in its place, or Phoenix governance would
// create a second, weaker way to permit the same class of command the ledger below
// refuses (fixed 2026-08-27: an earlier version exited immediately on a successful
// Phoenix consumption, so the local ledger's commandSha256/candidateCommit/target binding
// and audit record were never reached for a Phoenix admission). The canonical decision's
// OWN scope binds repository/candidate/packageId/action/environment/artifacts but not the
// literal command text, so it is deliberately treated as single-shot here too: this block
// always re-attempts consumption fresh (it never skips based on the local ledger's retry
// admission), so a second presentation of the identical command is refused by the
// canonical decision's own single-use disposition before the local ledger is even
// consulted — the local ledger's retry admission therefore only ever matters for
// non-Phoenix overrides. `nowEpochMs`/`observedAtEpochMs` sent to the governance-authority
// CLI are this process's own clock reading, never the agent-supplied reference file's
// claim, so the canonical decision's TTL cannot be defeated by an agent asserting a
// friendlier "now".
export function exactKeys(value, keys) { return value !== null && typeof value === "object" && !Array.isArray(value) && Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key)); }

export function readPhoenixOverrideReference(reference) {
  if (typeof reference !== "string" || reference === "" || reference.length > 512) return null;
  let value;
  try { value = JSON.parse(readFileSync(reference, "utf8")); } catch { return null; }
  if (!exactKeys(value, ["schema", "authorityRequest", "consumption"]) || value.schema !== PHOENIX_OVERRIDE_REFERENCE_SCHEMA
    || !exactKeys(value.authorityRequest, ["schema", "repositoryFingerprint", "decisionId", "candidate", "checkpoint", "nowEpochMs"])
    || value.authorityRequest.schema !== "pipeline.governance-authority-request.v1"
    || !exactKeys(value.consumption, ["decisionId", "eventId", "idempotencyKey", "observedAtEpochMs"])) return null;
  return value;
}

// Adapted, NOT verbatim: at 998a609 the authority reference was a fourth segment produced
// by splitOverrideValue. That parser is a merge-introduced binding whose three-segment
// contract (guardrails/git.md GIT-04, "the reason may itself contain |") the protected
// suite relies on, so it stays untouched; the same split is performed one level later and
// only on the Phoenix path. Semantics are identical to 998a609:531-543: everything before
// the third "|" is the reference, everything after it is the reason. Both halves must be
// non-empty, otherwise there is no reference and the fail-closed block below fires.
export function phoenixAuthorityArming(reasonSegment) {
  const thirdPipe = reasonSegment.indexOf("|");
  if (thirdPipe === -1) return { reference: null, reason: reasonSegment };
  const reference = reasonSegment.slice(0, thirdPipe);
  const reason = reasonSegment.slice(thirdPipe + 1);
  return reference === "" || reason === "" ? { reference: null, reason } : { reference, reason };
}

export function emit(code, lines) {
  process.stderr.write(lines.filter(Boolean).join("\n") + "\n");
  process.exit(code);
}

/**
 * normalizePathspecLexically(token) -- pure STRING segment collapse for a `--` pathspec
 * literal (GG-22's own fast-path exclusivity question, NVA-B-GG22FIX-2 F3, backlog/evidence/
 * 2026-09-06-nva-b-gg22fix-1-findings.md). No filesystem access -- `existsSync`/`realpathSync`
 * resolve a REAL path on THIS machine, which a pathspec literal being compared against a
 * `backlog/items/`/LEDGER_PATHS string prefix is not. This applies the same `.`/`..` segment
 * arithmetic git itself uses when resolving a pathspec, on the string alone: a `.` segment is
 * dropped; a `..` segment pops the previous segment, or (for a relative token with nothing left
 * to pop) is kept literally -- an escape past the pathspec's own root, which then correctly
 * fails every `backlog/`-prefixed check below instead of silently stopping at the root the way
 * a filesystem `path.resolve` would.
 */
export function normalizePathspecLexically(rawToken, platform = process.platform) {
  // C20 separator sweep: Git for Windows accepts `\` in a pathspec; split it like `/` there so `backlog\items\x.md` cannot
  // skip the backlog checks below. POSIX keeps `\` as an ordinary file-name character.
  const token = platform === "win32" ? rawToken.replace(/\\/gu, "/") : rawToken;
  const isAbsolute = token.startsWith("/");
  const out = [];
  for (const segment of token.split("/")) {
    if (segment === "" || segment === ".") continue;
    if (segment === "..") {
      if (out.length > 0 && out[out.length - 1] !== "..") out.pop();
      else if (!isAbsolute) out.push("..");
      continue;
    }
    out.push(segment);
  }
  return (isAbsolute ? "/" : "") + out.join("/");
}

// C105 (Q7): block product commits while an open (claimed/result-recorded) Critic round still sits at HEAD
// (or only evidence/admin commits behind HEAD) for a tracked Critic course feature. Committing product code
// before finalizing and registering that round causes irreversible CCA-TRANSPORT-SOURCE-DRIFT. Fail-open on any
// unreadable state; admits evidence/lineage/admin-doc commits and already-drifted/closed/multi-feature history.
const OPEN_CRITIC_PACKET_ID = /^[a-f0-9]{32}$/u;
const OPEN_CRITIC_OID = /^[a-f0-9]{40,64}$/u;
const OPEN_CRITIC_SAFE_FEATURE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;
function isCriticCourseEvidenceOrAdminPath(rawPath, featureId) {
  const norm = String(rawPath ?? "").replace(/\\/gu, "/").replace(/^\.\//u, "");
  if (norm === "") return true;
  if (norm === `specs/${featureId}/lifecycle.json`
    || norm.startsWith(`specs/${featureId}/evidence/`)
    || norm === `specs/${featureId}/acceptance.md`
    || norm === `specs/${featureId}/tracked-close.json`) return true;
  return norm === "docs/state.md"
    || norm.startsWith("docs/state-archive/")
    || norm === "docs/HISTORY.md"
    || norm === "HISTORY.md"
    || norm === "telemetry/costs.md"
    || norm.startsWith("telemetry/")
    || norm === ".claude/pipeline-state.json"
    || norm === "project/pipeline-state.json"
    || norm.startsWith("evidence/dispatch-critic-addendum-")
    || norm.startsWith("evidence/dispatch-record-");
}
export function openCriticRoundCommitRefusal({ root, commitPaths, gitRun } = {}) {
  try {
    if (typeof root !== "string" || root === "" || !Array.isArray(commitPaths) || commitPaths.length === 0 || typeof gitRun !== "function") return null;
    const head = gitRun(["rev-parse", "--verify", "--quiet", "HEAD"])?.trim() ?? "";
    if (!OPEN_CRITIC_OID.test(head)) return null;
    const specsListing = gitRun(["ls-tree", "-r", "--name-only", "-z", "HEAD", "--", "specs"]);
    if (!specsListing) return null;
    const tracked = new Set(specsListing.split("\0").filter(Boolean));
    const features = [...tracked]
      .map((p) => /^specs\/([a-z0-9-]+)\/lifecycle\.json$/u.exec(p)?.[1])
      .filter((id) => id !== undefined && OPEN_CRITIC_SAFE_FEATURE.test(id) && tracked.has(`specs/${id}/design/critic-review-unit.json`));
    if (features.length === 0) return null;
    const commonRaw = gitRun(["rev-parse", "--git-common-dir"])?.trim() ?? "";
    if (!commonRaw) return null;
    const controlRoot = join(realpathSync(resolve(root, commonRaw)), "agent-pipeline", "critic-packets");
    if (!existsSync(controlRoot)) return null;
    const recent = readdirSync(controlRoot)
      .filter((name) => OPEN_CRITIC_PACKET_ID.test(name))
      .map((name) => { try { return { name, mtimeMs: lstatSync(join(controlRoot, name)).mtimeMs }; } catch { return null; } })
      .filter(Boolean)
      .sort((a, b) => b.mtimeMs - a.mtimeMs)
      .slice(0, 20);
    if (recent.length === 0) return null;
    const historyWindow = (gitRun(["rev-list", "--first-parent", "--max-count=12", head]) ?? "")
      .split("\n").map((line) => line.trim()).filter(Boolean);
    const featureSet = new Set(features);
    for (const { name: packetId } of recent) {
      let state = null, packet = null;
      try { state = JSON.parse(readFileSync(join(controlRoot, packetId, "state.json"), "utf8")); } catch { continue; }
      if (state?.phase !== "claimed" && state?.phase !== "result-recorded") continue;
      try { packet = JSON.parse(readFileSync(join(controlRoot, packetId, "packet.json"), "utf8")); } catch { continue; }
      const candidateCommit = packet?.candidate?.commit;
      if (typeof candidateCommit !== "string" || !historyWindow.includes(candidateCommit)) continue;
      const specRef = Array.isArray(packet?.references)
        ? packet.references.find((ref) => ref?.kind === "spec" && typeof ref.path === "string")?.path ?? ""
        : "";
      const featureId = /^specs\/([a-z0-9-]+)\//u.exec(specRef.replace(/\\/gu, "/"))?.[1]
        ?? (features.length === 1 ? features[0] : null);
      if (!featureId || !featureSet.has(featureId)) continue;
      if (candidateCommit !== head) {
        const between = gitRun(["diff", "--name-only", "-z", candidateCommit, head, "--"]);
        if (between === null) continue;
        const betweenPaths = between.split("\0").filter(Boolean);
        if (betweenPaths.some((p) => !isCriticCourseEvidenceOrAdminPath(p, featureId))) continue;
      }
      const nonEvidence = commitPaths.filter((p) => !isCriticCourseEvidenceOrAdminPath(p, featureId));
      if (nonEvidence.length === 0) continue;
      const shown = nonEvidence.slice(0, 5).join(", ") + (nonEvidence.length > 5 ? ` (+${nonEvidence.length - 5} more)` : "");
      return [
        `[git-guard] BLOCKED GG-CRITIC-ROUND-OPEN: Critic packet ${packetId} (phase "${state.phase}", candidate ${candidateCommit.slice(0, 12)}) for feature "${featureId}" is still open and has not been finalized/registered yet.`,
        `[git-guard] Why: committing product changes (${shown}) on top of ${candidateCommit.slice(0, 12)} BEFORE finalizing the Critic round causes CCA-TRANSPORT-SOURCE-DRIFT and makes the round unregisterable.`,
        `[git-guard] Next: finalize and register the Critic round first (\`critic-round close\` or \`session-critic-finalizer.mjs finalize\` + \`register-feature-package.mjs --add-review-lineage --packet ${packetId} --feature ${featureId}\`), commit its lineage files, and ONLY THEN commit your product fixes.`,
      ];
    }
    return null;
  } catch {
    return null;
  }
}

export const matched = [];
