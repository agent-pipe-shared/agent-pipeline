#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0
// guard-git.mjs -- git-guard union (R2 of specs/sprint-nova-epic/implementation/one-approval-all-layers-design.md).

import { existsSync, readFileSync, realpathSync } from "node:fs";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { isAbsolute, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { isDirectInvocation } from "../lib/entrypoint.mjs";
import { err, exit, runGuardBody } from "../lib/guard-run.mjs";
import { commitMessageFindings, commitTypeFindings, markerPolicyMode, parseIntegrationTrailerBlock, finishedCommitMessageFindings, ONE_COMMAND_TRAILER_FORM } from "../lib/commit-message-policy.mjs";
import { stripQuotedSegments, normalizeGlobalGitOptions, tokenizeArgv } from "../lib/git-cmd.mjs";
import { commitCommandPaths, runningGoldfishCommitNotice } from "../lib/running-goldfish-scope.mjs";
import { isSuccessfulSpawn } from "../lib/successful-spawn.mjs";
import { verifyQualityPackageIntegrationPreCommit } from "../lib/signed-quality-package.mjs";
import { hasAdministrativeDispatch, inspectAdministrativeCommit, administrativeCommitPathspec } from "../lib/administrative-commit-policy.mjs";
import { LEGACY_GUARD_AUDIT, LEGACY_GUARD_CONFIG, LEGACY_STATE, NEUTRAL_GUARD_AUDIT, NEUTRAL_GUARD_CONFIG, NEUTRAL_STATE, resolveProjectAuthorityPaths } from "../lib/project-authority.mjs";
import { observeGovernanceScope } from "../lib/governance-scope.mjs";
import { appendGuardOverrideLedgerEntry, guardOverrideLedger, readGuardOverrideLedgerEntries } from "../lib/guard-override-ledger.mjs";
import { UNION_BLOCKERS, RAW_BLOCKERS, PRENORM_BLOCKERS, dangerousGitFindings } from "./git-dangerous-policy.mjs";
import { recursiveDeleteFinding } from "./recursive-delete-policy.mjs";
import { msysToWindows, relativeUnderRoot } from "../lib/path-spelling.mjs";
import { EXTRA_BLOCKERS, KNOWN_RULE_IDS, OVERRIDE_ARMING_TTL_DEFAULT_SECONDS, SIGNED_ROUTE_HINT, admitSignedPush, admitsRetry, exactKeys, ledgers, matched, normalizePathspecLexically, notices, observedCandidateCommit, openCriticRoundCommitRefusal, overrideTarget, parseInlineArming, phoenixAuthorityArming, readPhoenixOverrideReference, sha256, splitOverrideValue, warnings } from "./guard-git-support.mjs";

const GOVERNANCE_AUTHORITY_CLI = fileURLToPath(new URL("../scripts/governance-authority.mjs", import.meta.url));

// ADR-0127 D2 (design slice S4): the rule body below is `evaluatePreToolUse(input, ctx)`. It never calls `process.exit` and never touches the process
// streams: `exit`/`err` (lib/guard-run.mjs) end it and write its stderr, `runGuardBody` turns that into `{ exitCode, stdout, stderr }`. The direct
// entry at the end of this file reads stdin, calls it and exits exactly as before. An exit never travels through a `try` whose `catch` would swallow
// it: the one `emit` that used to sit inside a fail-open `try` (GG-22) records its refusal there and emits it after the block.
// The support module's call state (warnings, notices, matched, extra blockers, ledger handles) is module-level there, so each call clears it first.
function emit(code, lines) {
  err(lines.filter(Boolean).join("\n") + "\n");
  exit(code);
}

export async function evaluatePreToolUse(input, ctx) {
return runGuardBody(async () => {
warnings.length = 0;
notices.length = 0;
matched.length = 0;
EXTRA_BLOCKERS.length = 0;
ledgers.clear();

// ---- read tool input (fail-open) --------------------------------------------------
let cmd = "";

// C23 (Antigravity greenfield F24): the Antigravity adapter starts this hook in the project root and carries the directory the command
// really runs in as tool_input.cwd, so a child in its own worktree had `-F scratch/msg.txt` looked up in the parent repository.
let toolCwd = null;

try {
  cmd = String(input?.tool_input?.command ?? input?.tool_input?.CommandLine ?? "");
  if (typeof input?.tool_input?.cwd === "string" && isAbsolute(input.tool_input.cwd)) toolCwd = input.tool_input.cwd;
  // A governed child's tool_input is projected onto the parent repository for policy; the adapter carries its real directory beside it.
  if (typeof input?.native_child_cwd === "string" && isAbsolute(input.native_child_cwd)) toolCwd = input.native_child_cwd;
} catch {
  exit(0); // fail-open: guard is a safety net, not a prison
}
if (!cmd) exit(0);

// ---- normalize: strip quoted segments, then lowercase ------------------------------
// Commit messages and prose live in quotes; destructive flags never do.
// stripQuotedSegments/normalizeGlobalGitOptions now live in ../lib/git-cmd.mjs
// (extracted verbatim — zero behavior change).
const stripped = stripQuotedSegments(cmd);

const c = stripped.toLowerCase();

// ---- normalize: strip recognized global git options between `git` and the subcommand
// (a Phase-4 finding — see header GLOBAL-OPTION NORMALIZATION invariant) ------
const normalizedC = normalizeGlobalGitOptions(c);

const normalizedStripped = normalizeGlobalGitOptions(stripped);

// C71 R4: everything the body reads of the process comes from its context (the direct entry passes process.env and process.cwd(), so it reads what it always read);
// the Codex and Antigravity adapters pass THEIR env (the project root, PIPELINE_REQUIRE_TYPED_HUMAN_OVERRIDE) and root, which their spawned twin used to get as its own.
const ctxEnv = ctx?.env ?? process.env;
const ctxCwd = ctx?.cwd ?? process.cwd();

const projectDir = ctxEnv.CLAUDE_PROJECT_DIR || ctxCwd;

const governanceScope = observeGovernanceScope({ rootDir: projectDir });

if (!governanceScope.requiresEnforcement) {
  // The shipped dangerous union remains independent of project enrollment.
  // No project conventions, keys, override consumption or audit writes occur.
  const dangerous = dangerousGitFindings(cmd);
  if (dangerous.length) {
    err(dangerous.map(rule => '[git-guard] BLOCKED ' + rule.id + ': ' + rule.why).join('\n') + '\n');
    exit(2);
  }
  exit(0);
}

const authority = resolveProjectAuthorityPaths({ rootDir: projectDir });

const guardConfigRelPath = authority.status === "ready"
  ? authority.guardConfig
  : (existsSync(join(projectDir, NEUTRAL_GUARD_CONFIG)) ? NEUTRAL_GUARD_CONFIG : LEGACY_GUARD_CONFIG);

const guardAuditRelPath = authority.status === "ready"
  ? authority.guardAudit
  : (existsSync(join(projectDir, NEUTRAL_GUARD_AUDIT)) ? NEUTRAL_GUARD_AUDIT : LEGACY_GUARD_AUDIT);

// Same resolve-then-fall-back shape the two paths above use. Read ONLY by the GG-03
// signed-push admission below; an unreadable/absent State is simply "no approval", never
// an allow.
const guardStateRelPath = authority.status === "ready"
  ? (authority.state ?? NEUTRAL_STATE)
  : (existsSync(join(projectDir, NEUTRAL_STATE)) ? NEUTRAL_STATE : LEGACY_STATE);

const configPath = join(projectDir, guardConfigRelPath);

let projectConfig = null;

let rawConfig = null;

if (true) { try {
  rawConfig = readFileSync(configPath, "utf8");
} catch {
  // File absent → union only. Fail-safe and silent: this is the normal case.
} }

if (rawConfig !== null) {
  try {
    const cfg = JSON.parse(rawConfig);
    projectConfig = cfg;
    const list = cfg?.extraDenyPatterns;
    if (list !== undefined && !Array.isArray(list)) {
      warnings.push('"extraDenyPatterns" is not an array -> ignored');
    }
    for (const [i, entry] of (Array.isArray(list) ? list : []).entries()) {
      if (typeof entry?.pattern !== "string" || entry.pattern === "") {
        warnings.push(`extraDenyPatterns[${i}]: missing/empty "pattern" -> entry skipped`);
        continue;
      }
      try {
        EXTRA_BLOCKERS.push({
          id: typeof entry?.id === "string" && entry.id !== "" ? entry.id : `PX-${i + 1}`,
          re: new RegExp(entry.pattern, "i"),
          why:
            typeof entry?.reason === "string" && entry.reason !== ""
              ? entry.reason
              : `Project deny pattern matched: ${entry.pattern}`,
          origin: `project guard-config (${guardConfigRelPath})`,
        });
      } catch (e) {
        warnings.push(`extraDenyPatterns[${i}]: invalid regex (${e.message}) -> entry skipped`);
      }
    }
  } catch (e) {
    warnings.push(`unparseable JSON (${e.message}) -> union rules only`);
  }
}

const inlineArm = parseInlineArming(cmd);

// raw (NOT quote-stripped, NOT global-opt-normalized), lowercased, with the inline
// override arming prefix excluded so an arming REASON text can never trip RAW_BLOCKERS.
const rawForQuoteRules = ((inlineArm && inlineArm.remainder) ?? cmd).toLowerCase();

const envArmRaw = ctxEnv.PIPELINE_GUARD_OVERRIDE;

let armingRaw = null;

if (inlineArm) {
  armingRaw = inlineArm.value;
  if (envArmRaw) {
    notices.push(
      "[git-guard] Note: inline PIPELINE_GUARD_OVERRIDE prefix takes precedence over the session-level env var; the env arming is ignored.",
    );
  }
} else if (envArmRaw) {
  armingRaw = envArmRaw;
}

/** @type {null | {malformed: true, reason: string} | {malformed: false, rule: string, token: string, reason: string}} */
let arming = null;

if (armingRaw !== null) {
  const parsed = splitOverrideValue(armingRaw);
  if (ctxEnv.PIPELINE_REQUIRE_TYPED_HUMAN_OVERRIDE === "1") {
    arming = { malformed: true, reason: "the Codex adapter requires a digest-bound attended Human override capability" };
  } else if (!parsed || parsed.rule === "" || parsed.token === "" || parsed.reason === "") {
    arming = { malformed: true, reason: "fewer than three segments, or an empty rule/token/reason" };
  } else if (!KNOWN_RULE_IDS.has(parsed.rule)) {
    arming = { malformed: true, reason: `rule id "${parsed.rule}" is unknown to the union and the loaded guard-config` };
  } else {
    arming = { malformed: false, rule: parsed.rule, token: parsed.token, reason: parsed.reason };
  }
}

function ledgerFor(target) {
  if (!ledgers.has(target.root)) ledgers.set(target.root, guardOverrideLedger(target.root, { treeFallback: guardAuditRelPath }));
  return ledgers.get(target.root);
}

function ledgerLabel() {
  try { return ledgerFor({ root: realpathSync(projectDir) }).label; } catch { return guardAuditRelPath; }
}

function readLedgerEntries(target) {
  // absent/unreadable ledger -> nothing consumed yet; a corrupt line is ignored (read side stays fail-open).
  return readGuardOverrideLedgerEntries(ledgerFor(target));
}

function findConsumption(rule, token, target) {
  return readLedgerEntries(target).find((e) => e && e.rule === rule && e.token === token && (!e.targetSha256 || e.targetSha256 === target.sha256)) ?? null;
}

function appendLedger(entry, target) {
  return appendGuardOverrideLedgerEntry(ledgerFor(target), entry); // false: fail-closed, caller must NOT apply the override
}

function overrideArmingTtlSeconds() {
  const configured = projectConfig?.overrideArmingTtlSeconds;
  return typeof configured === "number" && Number.isFinite(configured) && configured > 0
    ? configured
    : OVERRIDE_ARMING_TTL_DEFAULT_SECONDS;
}

function phoenixGovernedProject() { return existsSync(join(projectDir, "governance", "events", "registry.json")); }

function currentCandidate() {
  const invoked = spawnSync("git", ["-C", projectDir, "rev-parse", "HEAD", "HEAD^{tree}"], { encoding: "utf8", timeout: 5000, env: ctxEnv });
  const lines = isSuccessfulSpawn(invoked) ? invoked.stdout.trim().split("\n") : [];
  return lines.length === 2 && /^[a-f0-9]{40,64}$/u.test(lines[0]) && /^[a-f0-9]{40,64}$/u.test(lines[1]) ? { commit: lines[0], tree: lines[1] } : null;
}

function invokeGovernanceAuthority(flag, request) {
  const invoked = spawnSync(process.execPath, [GOVERNANCE_AUTHORITY_CLI, "--repo", projectDir, flag, JSON.stringify(request)], { encoding: "utf8", timeout: 5000, env: ctxEnv });
  if (!isSuccessfulSpawn(invoked)) return null;
  try { return JSON.parse(invoked.stdout); } catch { return null; }
}

function consumePhoenixOverrideAuthority(reference, rule) {
  const expectedCandidate = currentCandidate();
  if (!expectedCandidate) return "the current repository candidate could not be read";
  // `nowEpochMs` drives the canonical decision's own TTL check (resolveHumanGovernanceAuthority
  // denies "expired" once nowEpochMs > validity.expiresAtEpochMs); it is deliberately this
  // process's real clock reading, never `reference.authorityRequest.nowEpochMs` as parsed from
  // the agent-supplied reference file, or an agent could assert a friendlier "now" and defeat
  // the TTL entirely. The rest of authorityRequest is untouched -- only the trust-sensitive
  // clock field is substituted.
  const authority = invokeGovernanceAuthority("--request-json", { ...reference.authorityRequest, nowEpochMs: Date.now() });
  const scope = authority?.scope;
  let guardDigest;
  try { guardDigest = createHash("sha256").update(readFileSync(fileURLToPath(import.meta.url))).digest("hex"); } catch { return "the guarded artifact digest could not be read"; }
  if (authority?.granted !== true || authority.decisionId !== reference.authorityRequest.decisionId
    || !exactKeys(scope, ["repositoryFingerprint", "candidate", "packageId", "action", "environment", "artifacts"])
    || !exactKeys(scope.candidate, ["commit", "tree"])
    || scope.candidate.commit !== expectedCandidate.commit || scope.candidate.tree !== expectedCandidate.tree
    || scope.action !== `OVERRIDE.${rule}` || scope.environment !== "local"
    || !Array.isArray(scope.artifacts) || !scope.artifacts.some((artifact) => exactKeys(artifact, ["path", "sha256"]) && artifact.path === "plugins/pipeline-core/hooks/guard-git.mjs" && artifact.sha256 === guardDigest)) {
    return "the canonical human-governance decision does not authorize this exact override tuple";
  }
  const consume = {
    schema: "pipeline.governance-authority-consume-request.v1",
    repositoryFingerprint: reference.authorityRequest.repositoryFingerprint,
    decisionId: authority.decisionId,
    decisionDigest: authority.decisionDigest,
    candidate: expectedCandidate,
    checkpoint: reference.authorityRequest.checkpoint,
    // Same substitution as above and for the same reason: the liveness re-check performed
    // under the append lock (human-governance-ledger.mjs assertAppend) re-runs the TTL check
    // against this value, so it must be real time too, not `reference.consumption.observedAtEpochMs`.
    observedAtEpochMs: Date.now(),
    consumption: {
      decisionId: reference.consumption.decisionId,
      eventId: reference.consumption.eventId,
      idempotencyKey: reference.consumption.idempotencyKey,
    },
  };
  const consumed = invokeGovernanceAuthority("--consume-request-json", consume);
  if (consumed?.consumed !== true || consumed.outcome !== "appended" || consumed.decisionId !== authority.decisionId) return "the canonical human-governance decision could not be consumed";
  return null;
}

// ---- verdict -------------------------------------------------------------------------
function formatBlockHeader(rule) {
  return (
    `BLOCKED (git-guard, plugin pipeline-core): ${rule.why}\n` +
    `Rule ID: ${rule.id}\n` +
    `Rule origin: ${rule.origin}\n` +
    `Command: ${cmd}`
  );
}

function overrideProcedureText(rule) {
  const phoenixReference = phoenixGovernedProject()
    ? `\n  Phoenix:    PIPELINE_GUARD_OVERRIDE="${rule.id}|<token>|<authority-reference.json>|<reason>" <command>\n  The reference must resolve and consume a canonical decision scoped to OVERRIDE.${rule.id}.`
    : "";
  return (
    `Override: if this is genuinely intended, run the double-confirmation procedure (guardrails/git.md GIT-04) — ` +
    `explain the command and the reason, get the PO's confirmation, then their explicit "OVERRIDE ${rule.id}", ` +
    `then arm and re-run:\n` +
    `  Bash:       PIPELINE_GUARD_OVERRIDE="${rule.id}|<token>|<reason>" <command>\n` +
    `  PowerShell: $env:PIPELINE_GUARD_OVERRIDE='${rule.id}|<token>|<reason>'; <command>` + phoenixReference + `\n` +
    `Fallback (mechanism unavailable): the PO runs the command manually in their own terminal — the guard binds agents, not humans.`
  );
}

function blockNormal(rule) {
  const lines = [formatBlockHeader(rule), overrideProcedureText(rule)];
  if (arming?.malformed) {
    lines.push(`[git-guard] WARN: override malformed (${arming.reason}) -> ignored, rule evaluation unaffected.`);
  }
  lines.push(...notices);
  emit(2, lines);
}

function blockNonOverridable(rule) {
  const lines = [
    formatBlockHeader(rule),
    `No agent-side override exists for ${rule.id}: changing or bypassing the hook that evaluates this command would erase the control boundary itself.`,
  ];
  if (armingRaw !== null) lines.push(`[git-guard] Any supplied override arming is ignored for non-overridable rule ${rule.id}.`);
  lines.push(...notices);
  emit(2, lines);
}

function blockOverrideConsumed(rule, priorEntry) {
  const lines = [
    formatBlockHeader(rule),
    `Override rejected: the token "${arming.token}" for rule ${arming.rule} was already consumed ` +
      `(one-time use${priorEntry?.ts ? `, at ${priorEntry.ts}` : ""}) — arm a fresh token.`,
    "An arming is re-presentable only for the byte-identical command, against the same candidate commit, in the same " +
      "physical project, and before it expires; anything else is a second authorized act and needs a second authorization.",
    overrideProcedureText(rule),
    ...notices,
  ];
  emit(2, lines);
}

function blockLedgerFailure(rule) {
  const lines = [
    formatBlockHeader(rule),
    `Override NOT applied: the audit ledger (${ledgerLabel()}) could not be written — ` +
      `fail-closed, an override without an audit record is never applied.`,
    overrideProcedureText(rule),
    ...notices,
  ];
  emit(2, lines);
}

function blockTargetBindingFailure(rule) {
  emit(2, [
    formatBlockHeader(rule),
    "Override NOT applied: command target and ledger target are not one confirmed physical project — fail-closed.",
    overrideProcedureText(rule),
    ...notices,
  ]);
}

function allowWithOverride(status, expiresAt) {
  const lines = [
    status === "retry"
      ? `[git-guard] OVERRIDE APPLIED (retry of the same arming — identical command, same candidate, valid until ${expiresAt}): rule ${arming.rule}, token ${arming.token}.`
      : `[git-guard] OVERRIDE APPLIED (one-time, this arming is valid until ${expiresAt} for this exact command and candidate): rule ${arming.rule}, token ${arming.token}.`,
    `Reason: ${arming.reason}`,
    `Ledger: ${ledgerLabel()} (appended).`,
    ...notices,
  ];
  emit(1, lines);
}

// Restored from 998a609:722-724 (verbatim) — the Phoenix authority refusal.
function blockHumanAuthorityFailure(rule, reason) {
  emit(2, [formatBlockHeader(rule), `Override NOT applied: ${reason}.`, overrideProcedureText(rule), ...notices]);
}

// Adapted from 998a609:725-735: at 998a609 this was the canonicalAuthority=true branch of
// allowWithOverride, and it used to exit here directly. It no longer does (2026-08-27 fix):
// a Phoenix admission must still pass through the local consumption ledger below (per-command
// binding, retry admission, TTL, and an actual audit record) exactly like a local-token
// admission — this function only records that the additional canonical-decision requirement
// was satisfied and lets control fall through; `arming.reason` is narrowed from the raw
// "<reference>|<reason>" pair to just the clean reason so the ledger entry and the eventual
// allow message below record the human-readable reason, not the reference file path.
function noteConsumedPhoenixAuthority(reason) {
  notices.push(
    `[git-guard] Phoenix canonical human-governance decision consumed (additional requirement, one-time): rule ${arming.rule}, token ${arming.token}.`,
  );
  arming = { ...arming, reason };
}

// All deny rules are always evaluated; consumption is decided on the FINAL verdict
// (evaluation order and consumption semantics) — never exit on first match.
// ---- GIT-03: correlation data must not enter commit metadata -------------------------
//
// Deliberately evaluated BEFORE the deny-rule union and deliberately NOT overridable. The
// override mechanism exists for rules whose violation is recoverable; this one's is not.
// A commit that reaches a public remote carrying a session URL cannot be un-published, and
// this repository has the receipts: 53 of 74 such commits were already public and
// unrewritable by the time a human noticed by reading them.
//
// The marker half (`AI-Assisted: true`) is config-gated and defaults to off -- see
// ../lib/commit-message-policy.mjs for why the two halves are not the same kind of rule.
function gitInvocationCwd(command) {
  const tokens = tokenizeArgv(command);
  let index = 0;
  while (/^[A-Za-z_][A-Za-z0-9_]*=/.test(tokens[index] ?? "")) index += 1;
  if (/^(?:.*[/\\])?env$/i.test(tokens[index] ?? "")) {
    index += 1;
    while (tokens[index] !== undefined && (/^[A-Za-z_][A-Za-z0-9_]*=/.test(tokens[index]) || tokens[index].startsWith("-"))) index += 1;
  }
  if (!/^(?:.*[/\\])?git(?:\.exe)?$/i.test(tokens[index] ?? "")) return null;
  index += 1;
  let cwd = toolCwd ?? ctxCwd;
  while (index < tokens.length) {
    const token = tokens[index];
    if (token === "-C") {
      if (tokens[index + 1] === undefined) return null;
      cwd = resolve(cwd, tokens[index + 1]);
      index += 2;
      continue;
    }
    if (token.startsWith("-C") && token.length > 2) {
      cwd = resolve(cwd, token.slice(2));
      index += 1;
      continue;
    }
    if (token === "-c" || token === "--git-dir" || token === "--work-tree" || token === "--namespace") {
      if (tokens[index + 1] === undefined) return null;
      index += 2;
      continue;
    }
    if (token.startsWith("--git-dir=") || token.startsWith("--work-tree=") || token.startsWith("--namespace=")) { index += 1; continue; }
    if (token.startsWith("-") && token !== "-") { index += 1; continue; }
    break;
  }
  return cwd;
}

const invokingGitCwd = gitInvocationCwd(cmd);

function countCommitMessageFlags(command) {
  const tokens = tokenizeArgv(command);
  let count = 0;
  let afterSubcommand = false;
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index];
    if (!afterSubcommand) {
      if (token === "commit") afterSubcommand = true;
      continue;
    }
    if (token === "--") break;
    if (token === "-m" || token === "--message") {
      count += 1;
      index += 1;
      continue;
    }
    if ((token.startsWith("-m") && token.length > 2) || token.startsWith("--message=")) {
      count += 1;
      continue;
    }
    if (token === "-F" || token === "--file" || token === "--trailer" || token === "--author" || token === "--date") {
      index += 1;
    }
  }
  return count;
}

let inspection;

if (true) {
  const markerMode = markerPolicyMode(projectConfig);
  inspection = commitMessageFindings(cmd, {
    readFile: (path) => {
      // Message files are resolved against the invoking PROCESS cwd, not CLAUDE_PROJECT_DIR.
      // In a worktree-isolated subagent, CLAUDE_PROJECT_DIR (== projectDir above) is the MAIN
      // checkout while the process cwd is the worktree -- a `-F scratch/msg.txt` written inside
      // the worktree was looked for in the main checkout and refused as
      // GIT-03-UNREADABLE-MESSAGE-FILE even though the file existed (2026-08-28, backlog/items/
      // 2026-08-28-a-relative-commit-message-file-is-unreadable-from-a-worktree.md). The
      // containment boundary is likewise derived from the cwd's OWN repository root (`git
      // rev-parse --show-toplevel`, which inside a worktree yields the worktree itself, never
      // the main checkout) rather than projectDir -- deliberately narrower than "anything under
      // the main root", which would admit a sibling worktree's files. A cwd that is not inside a
      // git repository at all (e.g. a hermetic test fixture) falls back to the cwd itself. A `-F
      // ../../elsewhere` is still not followed: this check exists to read what is about to be
      // committed here. A refusal here is not a pass -- commitMessageFindings reports it as
      // GIT-03-UNREADABLE-MESSAGE-FILE, a blocking finding, precisely because "outside the
      // project" is where an agent's own scratch directory usually lives (2026-08-06 Critic
      // round, F3).
      if (invokingGitCwd === null) throw new Error("Git invocation context is unresolved");
      const commitCwd = invokingGitCwd;
      let commitRoot = resolve(commitCwd);
      const toplevel = spawnSync("git", ["-C", commitCwd, "rev-parse", "--show-toplevel"], { encoding: "utf8", shell: false, timeout: 5000, env: ctxEnv });
      if (isSuccessfulSpawn(toplevel)) {
        const out = String(toplevel.stdout ?? "").trim();
        if (out) commitRoot = resolve(out);
      }
      // C20 separator sweep: an MSYS (`/d/...`) or other-drive-letter-case spelling of a file inside the project is inside
      // it (lib/path-spelling.mjs); every other location stays "outside the project".
      const absolute = resolve(commitCwd, process.platform === "win32" ? msysToWindows(path) : path);
      if (!absolute.startsWith(`${commitRoot}${sep}`) && absolute !== commitRoot
        && relativeUnderRoot(absolute, commitRoot) === null) {
        throw new Error("outside the project");
      }
      return readFileSync(absolute, "utf8");
    },
    requireMarker: markerMode !== "off",
    requireDispatch: markerMode !== "off",
  });
  if (inspection.message !== null) {
    if (hasAdministrativeDispatch(inspection.message)) {
      const administrativeAdmission = invokingGitCwd === null ? null : inspectAdministrativeCommit({repoRoot:invokingGitCwd,message:inspection.message,pathspec:administrativeCommitPathspec(cmd)});
      const verified = finishedCommitMessageFindings(inspection.message,{administrativeAdmission});
      inspection.findings = inspection.findings.filter((finding)=>finding.code!=="GIT-03-ADMINISTRATIVE-EVIDENCE-REQUIRED");
      inspection.findings.push(...verified.findings.filter((finding)=>finding.code.startsWith("GIT-03-ADMINISTRATIVE-")));
    }
    const integration = parseIntegrationTrailerBlock(inspection.message);
    if (integration.ok) {
      // Resolve Git's command context, including every leading `-C`, against the
      // invoking process directory. The process's configured project root may be
      // the main checkout while this command targets a linked worktree.
      let repoRoot = null;
      if (invokingGitCwd !== null) {
        const rootResult = spawnSync("git", ["-C", invokingGitCwd, "rev-parse", "--show-toplevel"], { encoding: "utf8", shell: false, timeout: 5000, env: ctxEnv });
        if (isSuccessfulSpawn(rootResult)) {
          const value = String(rootResult.stdout ?? "").trim();
          if (value) repoRoot = resolve(value);
        }
      }
      const verified = repoRoot === null ? null : verifyQualityPackageIntegrationPreCommit({ repoRoot, intentSha256: integration.intentSha256 });
      const integrationAdmission = verified?.ok === true && verified.code === "QUALITY-PACKAGE-INTEGRATION-PRECOMMIT-VERIFIED"
        ? {
          schema: "pipeline.signed-quality-package-integration-evidence.v1",
          intentSha256: integration.intentSha256,
          messageSha256: createHash("sha256").update(inspection.message.replace(/\r\n/gu, "\n"), "utf8").digest("hex"),
          phase: "precommit",
          code: verified.code,
        }
        : null;
      const finalMessageFindings = finishedCommitMessageFindings(inspection.message, { integrationAdmission }).findings;
      inspection.findings = inspection.findings.filter((finding) => finding.code !== "GIT-03-INTEGRATION-EVIDENCE-REQUIRED");
      inspection.findings.push(...finalMessageFindings.filter((finding) => finding.code.startsWith("GIT-03-INTEGRATION-")));
      if (integrationAdmission === null && !inspection.findings.some((finding) => finding.code === "GIT-03-INTEGRATION-EVIDENCE-REQUIRED")) {
        inspection.findings.push({ code: "GIT-03-INTEGRATION-EVIDENCE-REQUIRED", detail: "the signed integration authorization could not be verified for this invoking worktree" });
      }
    }
  }
  const conventionCodes = new Set([
    "GIT-03-MARKER-MISSING",
    "GIT-03-MARKER-AMBIGUOUS",
    "GIT-03-DISPATCH-MISSING",
    "GIT-03-DISPATCH-AMBIGUOUS",
    "GIT-03-DISPATCH-MALFORMED",
    // C30-19: a glued trailer block is a structure fault of the provenance convention, so it follows the same warn/off modes.
    "GIT-03-TRAILERS-GLUED-TO-BODY",
  ]);
  const blocking = inspection.findings.filter((finding) => !conventionCodes.has(finding.code) || markerMode === "blocking");
  const warningOnly = inspection.findings.filter((finding) => conventionCodes.has(finding.code) && markerMode === "warn");
  if (blocking.length > 0) {
    const hasConvention = blocking.some((f) => conventionCodes.has(f.code));
    const detailOf = (f) => (hasConvention ? f.detail.replace(/;\s*end the message with [\s\S]*$/u, "") : f.detail);
    emit(2, [
      `BLOCKED (git-guard GIT-03, plugin pipeline-core): this commit message carries ${blocking.map(detailOf).join(" and ")}.`,
      `Codes: ${blocking.map((f) => f.code).join(", ")}. Inspected: ${inspection.sources.join(", ")}.`,
      "guardrails/git.md GIT-03: the anonymous `AI-Assisted: true` marker is the COMPLETE assistance signal.",
      "Provider or model co-author trailers, session URLs or IDs, and account identifiers turn public history into a correlation index, and public history cannot be unpublished.",
      "There is no override for this rule. Rewrite the message.",
      // Candidate 19 (D7, AGY and Codex greenfield): repeated refusals because the text named the rule but not the accepted form.
      ...(blocking.some((f) => conventionCodes.has(f.code))
        ? ["Accepted form: end the message with a blank line and exactly these two trailer lines and nothing else identifying provider, model or session: `AI-Assisted: true` and one `Dispatch:` line - `Dispatch: <task-id> (goldfish)` for a dispatched Goldfish, or `Dispatch: stage-0 (elephant)` for an Elephant commit of your own.",
          // C30-19: the one plain command comes first (`--trailer` flags, which Git keeps in one final block); the message file is the fallback.
          // G20-21 (AGY greenfield): several `-m` flags each start a new paragraph, so the two trailers were split by a blank line and refused again.
          `Commit in one plain command: \`${ONE_COMMAND_TRAILER_FORM}\` - one \`-m\` per paragraph, the two trailers only as \`--trailer\` flags, never as \`-m\` (each \`-m\` adds a blank line). For a long or multi-paragraph body, or one with non-ASCII text, a backslash or a newline inside an argument (guard-push refuses a parenthesised \`Dispatch: <id> (goldfish)\` in such a command), write the whole message to a file under scratch/ and commit with \`git commit -F scratch/<message-file>\`.`]
        : []),
      ...(blocking.some((f) => f.code === "GIT-03-DISPATCH-MISSING") && countCommitMessageFlags(cmd) > 1
        ? ['Hint: multiple -m flags insert blank lines that split trailers; pass --trailer "AI-Assisted: true" --trailer "Dispatch: ..." or -F <file>.']
        : []),
      "If the runner or host told you to add such lines (a commit-attribution reminder), the Pipeline rule wins: drop them (templates/prompts/agent-obligations.md, commit messages).",
    ]);
  }
  if (warningOnly.length > 0) {
    notices.push(`[git-guard] WARN: commit message provenance is incomplete (${warningOnly.map((finding) => finding.code).join(", ")}; GIT-03; commitTrailerPolicy is "warn").`);
  }
}

// ---- GIT-01: the commit subject must start with an admitted Conventional Commit type -------
//
// Independent from GIT-03 above: `emit()` ends the evaluator (it exits), so this only runs at all
// when the GIT-03 block above did not already exit. `inspection.message === null` correctly
// skips the check for an editor commit (CMP7's "not looked at, never clean" case) and for a
// non-`git commit` command -- no new special-casing needed.
if (inspection.message !== null) {
  const subjectLine = inspection.message.split("\n")[0];
  const typeCheck = commitTypeFindings(subjectLine);
  if (typeCheck.findings.length > 0) {
    emit(2, [
      `BLOCKED (git-guard GIT-01, plugin pipeline-core): ${typeCheck.findings.map((f) => f.detail).join(" and ")}.`,
      `Codes: ${typeCheck.findings.map((f) => f.code).join(", ")}.`,
      "guardrails/git.md GIT-01: the subject line must start with an admitted Conventional Commit type.",
      "Rewrite the message with an admitted type prefix (feat/fix/docs/refactor/test/chore/build/ci/perf/style).",
    ]);
  }
}

// ---- GG-22: a commit must not leave an earlier backlog status-flip unreconciled since ----
// the last backlog/transitions.ndjson touch -------------------------------------------------
//
// Stateless, recomputed fresh every invocation from repository STATE (staged diff + recent
// history) -- shells out to git via spawnSync exactly like the GG-03 push-verification code
// above (`gitObjectId`), never a regex against the raw command text. Debt detection is bounded
// to commits since the last reconciliation, never a scan of the whole item corpus. This is a
// plain deny, never wired into the override-arming machinery: the fix is always cheap and
// mechanical (run reconcile-backlog-ledger.mjs --activate, then commit its output), so there
// is no legitimate reason an agent would need to bypass it with `OVERRIDE GG-22`.
//
// Gated on `inspection.message !== null` (already computed above for GIT-03/GIT-01) rather
// than a fresh isGitCommit() call: that helper is private to ../lib/commit-message-policy.mjs
// (not exported), so re-deriving "is this a git commit" here would duplicate GIT-01's already-
// landed detection instead of reusing it. Same accepted edge case GIT-01 already lives with one
// block above: an editor-invoked commit with no -m/-F/heredoc message is not inspected
// (`inspection.message === null`) and is therefore not gated by GG-22 either -- this
// repository's own commit discipline (guard-lifecycle-ready's one-simple-command grammar)
// already requires -m/-F for every agent-issued commit, so this is not a practical gap for the
// agents this guard governs.
if (inspection.message !== null) {
  // The refusal is recorded inside the fail-open `try` and emitted after it (an exit must not pass through that `catch`).
  let gg22Refusal = null;
  try {
    const root = resolve(projectDir);
    const run = (args) => spawnSync("git", ["-C", root, ...args], { encoding: "utf8", shell: false, timeout: 5000, env: ctxEnv });

    const lastReconcileRun = run(["log", "-1", "--format=%H", "--", "backlog/transitions.ndjson"]);
    if (!isSuccessfulSpawn(lastReconcileRun)) throw lastReconcileRun.error ?? new Error("git log failed");
    // Bootstrap case: the ledger file has never been touched in this repository's history --
    // no-op the rule entirely until it exists once, rather than diffing against an empty ref.
    const lastReconcile = String(lastReconcileRun.stdout ?? "").trim();
    if (lastReconcile !== "") {
      const range = `${lastReconcile}..HEAD`;
      const touchedRun = run(["diff", "--name-only", range, "--", "backlog/items/"]);
      if (!isSuccessfulSpawn(touchedRun)) throw touchedRun.error ?? new Error("git diff failed");
      const itemsTouchedSinceReconcile = String(touchedRun.stdout ?? "").split("\n").map((line) => line.trim()).filter(Boolean);

      // Mirrors the frontmatter `status:` key check-backlog-state.mjs/reconcile-backlog-ledger.mjs
      // already parse; a `-status: <old>` line paired with a differently-valued `+status: <new>`
      // line in the same file's diff is a real status change. A Triage-only edit never touches
      // this line, so it never creates debt.
      const STATUS_DIFF_LINE = /^([+-])status:\s*(.+?)\s*$/;
      const debtPaths = [];
      for (const path of itemsTouchedSinceReconcile) {
        const fileDiffRun = run(["diff", range, "--", path]);
        if (!isSuccessfulSpawn(fileDiffRun)) throw fileDiffRun.error ?? new Error("git diff failed");
        let removedStatus = null;
        let addedStatus = null;
        for (const line of String(fileDiffRun.stdout ?? "").split("\n")) {
          const match = STATUS_DIFF_LINE.exec(line);
          if (!match) continue;
          if (match[1] === "-") removedStatus = match[2];
          else addedStatus = match[2];
        }
        if (removedStatus !== null && addedStatus !== null && removedStatus !== addedStatus) debtPaths.push(path);
      }

      if (debtPaths.length > 0) {
        // Scope the check to the paths THIS COMMIT actually names, not the shared index
        // (marker: pipeline.gg-22-scopes-debt-check-to-the-commit-pathspec;
        // backlog/items/2026-09-03-gg-22-reads-the-shared-index-so-a-concurrent-dispatch-blocks-an-unrelated-ledger-commit.md).
        // Under concurrent dispatch the index holds every agent's staged work, not just
        // this commit's own content -- reading `git diff --cached` unconditionally made an
        // unrelated agent's staged files block a correct, narrowly-pathspec'd ledger commit,
        // and each side's remediation was the other side's forbidden action (a genuine
        // deadlock, not a delay).
        //
        // `tokenizeArgv` is the SAME tokenizer already imported and used by
        // commitMessageFindings (above, GIT-03/GIT-01) to confirm this command is a git
        // commit -- reused here, not re-derived. This block does not re-answer "is this a
        // commit" (already known: we are inside `inspection.message !== null`); it only
        // asks a NEW question that block never needed: did the commit name an explicit
        // pathspec? Per this repository's own commit discipline (agent-obligations.md
        // §6: `git commit -F <msgfile> -- <paths>`), a pathspec always follows a literal
        // `--` token. A `-m`/`--message`/`-F`/`--file` flag consumes the token immediately
        // after it as its VALUE, so a `--` occurring there is message content, not a
        // separator, and is skipped when locating the real one.
        const commitTokens = tokenizeArgv(cmd);
        const PATHSPEC_VALUE_CONSUMING_FLAGS = new Set(["-m", "--message", "-F", "--file"]);
        let separatorIndex = -1;
        for (let idx = 0; idx < commitTokens.length; idx += 1) {
          if (commitTokens[idx] !== "--") continue;
          if (idx > 0 && PATHSPEC_VALUE_CONSUMING_FLAGS.has(commitTokens[idx - 1])) continue;
          separatorIndex = idx;
          break;
        }

        // NVA-B-GG22FIX-2 (backlog/evidence/2026-09-06-nva-b-gg22fix-1-findings.md F1): an
        // explicit `--` pathspec is this commit's WHOLE content -- and therefore usable in
        // place of `git diff --cached` below -- ONLY for the flag set actually present on THIS
        // invocation, never universally. Read in full from git-commit(1) (Git 2.53.0) for this
        // correction:
        //   -i/--include is documented to stage the pathspec paths IN ADDITION to whatever is
        //     already staged, then commit the WHOLE staged set -- a pathspec'd `-i` commit with
        //     an unrelated disallowed path already staged was admitted by the fe2d7afe fast
        //     path where the pre-fe2d7afe full-index check would have refused it (confirmed
        //     reachable, no crafting beyond an ordinary documented git flag).
        //   -a/--all documents its own auto-staging effect but never states how it combines
        //     with an explicit pathspec, unlike -i/-o (which both do) -- unconfirmed, so unsafe.
        //   -p/--patch/--interactive select hunks interactively -- content is not knowable from
        //     argv at all.
        //   --amend's tree is "prepared as usual (including the effect of -i/-o and pathspec)"
        //     but rebased onto a DIFFERENT parent (HEAD^) -- the disallowed-path question this
        //     block asks no longer reduces to plain pathspec exclusivity, so unsafe.
        // Everything in the two allow-lists below is read from the same source and is message,
        // authorship, signing or display metadata that never changes WHICH paths land in the
        // tree -- safe to combine with the fast path. Per this dispatch's own stop-condition
        // instruction, ANY token that is neither one of these NOR already-known message content
        // (PATHSPEC_VALUE_CONSUMING_FLAGS above) falls through to the full `git diff --cached`
        // check below, unchanged -- conservative by construction, never assumed safe.
        const PATHSPEC_EXCLUSIVE_SAFE_FLAGS = new Set([
          "-o", "--only",
          "-s", "--signoff", "--no-signoff",
          "-e", "--edit", "--no-edit",
          "-n", "--verify", "--no-verify",
          "--allow-empty", "--allow-empty-message",
          "--reset-author",
          "-v", "--verbose",
          "-q", "--quiet",
          "-S", "--gpg-sign", "--no-gpg-sign",
        ]);
        // TR-C-F (toil T51): --trailer only appends a message trailer; it never changes which paths land in the tree, so it is a value-taking safe flag.
        const PATHSPEC_EXCLUSIVE_SAFE_VALUE_FLAGS = new Set(["--author", "--date", "--trailer"]);
        const PATHSPEC_EXCLUSIVE_SAFE_VALUE_PREFIXES = ["--author=", "--date=", "--gpg-sign=", "--trailer="];
        let pathspecIsExclusive = separatorIndex !== -1;
        // TR-C-F2 (TR-C Critic F1): a token that was itself consumed as the value of a value-taking flag is a value, never a flag.
        // git reads the second `-m` of `-m <s> -m -m -i` and the second `--trailer` of `--trailer --trailer -i` as the VALUE of the
        // one before it, so the `-i` that follows is a real `--include`. `consumedAsValue` records that the previous token was
        // skipped as a value, and the look-behind below then does not apply to the token after it.
        let consumedAsValue = false;
        for (let idx = 0; pathspecIsExclusive && idx < separatorIndex; idx += 1) {
          const token = commitTokens[idx];
          const prevToken = idx > 0 ? commitTokens[idx - 1] : undefined;
          if (!consumedAsValue && prevToken !== undefined && (PATHSPEC_VALUE_CONSUMING_FLAGS.has(prevToken) || PATHSPEC_EXCLUSIVE_SAFE_VALUE_FLAGS.has(prevToken))) {
            consumedAsValue = true;
            continue;
          }
          consumedAsValue = false;
          if (token === "git" || token === "commit") continue;
          if (PATHSPEC_VALUE_CONSUMING_FLAGS.has(token) || PATHSPEC_EXCLUSIVE_SAFE_FLAGS.has(token) || PATHSPEC_EXCLUSIVE_SAFE_VALUE_FLAGS.has(token)) continue;
          if (token.startsWith("--message=") || token.startsWith("--file=")) continue;
          if (PATHSPEC_EXCLUSIVE_SAFE_VALUE_PREFIXES.some((prefix) => token.startsWith(prefix))) continue;
          pathspecIsExclusive = false;
        }

        // Lexical `.`/`..` segment collapse (normalizePathspecLexically, above) -- NVA-B-
        // GG22FIX-2 F3: `backlog/items/../../src/x.js` used to satisfy the `backlog/items/`
        // prefix test unnormalized while git itself resolves it outside `backlog/` entirely.
        // Replaces the old "strip a leading ./ only, never resolve .." approach: that was
        // exactly the gap F3 found.
        const explicitPathspec = separatorIndex === -1
          ? null
          : commitTokens.slice(separatorIndex + 1)
              .map((token) => token.trim())
              .filter(Boolean)
              .map((token) => normalizePathspecLexically(token));

        // A bare `git commit` (no pathspec, a trailing `--` naming none, or a pathspec paired
        // with a flag this block cannot prove exclusive) commits whatever is staged -- the
        // staged index genuinely IS this commit's content, so `git diff --cached` remains the
        // right question, unchanged from before this fix.
        let commitPaths;
        if (pathspecIsExclusive && explicitPathspec !== null && explicitPathspec.length > 0) {
          commitPaths = explicitPathspec;
        } else {
          const stagedRun = run(["diff", "--cached", "--name-only"]);
          if (!isSuccessfulSpawn(stagedRun)) throw stagedRun.error ?? new Error("git diff failed");
          commitPaths = String(stagedRun.stdout ?? "").split("\n").map((line) => line.trim()).filter(Boolean);
        }
        const LEDGER_PATHS = new Set(["backlog/transitions.ndjson", "backlog/STATUS.md", "backlog/index.json"]);
        // Allowed set = every backlog/items/*.md path (any item, not just debtPaths -- batched
        // multi-item closures across several commits before one shared reconciliation commit
        // are an established, legitimate pattern) UNION the ledger files themselves UNION the
        // backlog/items directory pathspec itself, named with or without a trailing slash.
        //
        // ALLOWED_ITEMS_DIR is ALLOWED_ITEMS_PREFIX with its trailing slash removed --
        // normalizePathspecLexically (above) drops empty path segments during its `.`/`..`
        // collapse, so a trailing-slash directory token ("backlog/items/") arrives here already
        // stripped to "backlog/items", identically to the bare form. Before this exact-match
        // admission existed, that collapse made the trailing-slash form fail the old
        // startsWith-only check the same way the bare form always did -- a legitimate
        // `git commit -F <msg> -- backlog/items/` was wrongly refused (2026-09-06,
        // backlog/items/2026-09-06-gg22-pathspec-normalization-false-blocks-a-trailing-slash-
        // directory-pathspec.md). A token that lexically resolves outside backlog/items (e.g.
        // `backlog/items/../../src/x.js` -> "src/x.js") matches neither this exact-match nor
        // the prefix check below, so the `../`-traversal fix (F3, NVA-B-GG22FIX-2) is unweakened.
        const ALLOWED_ITEMS_PREFIX = "backlog/items/";
        const ALLOWED_ITEMS_DIR = "backlog/items";
        const disallowed = commitPaths.filter(
          (path) => path !== ALLOWED_ITEMS_DIR && !path.startsWith(ALLOWED_ITEMS_PREFIX) && !LEDGER_PATHS.has(path),
        );
        if (disallowed.length > 0) {
          // Remediation order (marker: pipeline.gg-22-remediation-order-is-reconcile-last;
          // backlog/items/2026-08-29-gg-22s-own-remediation-order-creates-unclearable-ledger-debt.md):
          // item edits commit FIRST (batching several closures into one commit is fine), the
          // reconciler runs ONCE, and the ledger commit lands LAST. The inverse order (reconcile
          // before every pending item edit is committed) makes the reconciler consume working-tree
          // transitions that have not landed yet, so committing those item edits afterwards creates
          // fresh, unreconcilable debt -- confirmed live 2026-08-29. This mirrors the comment above:
          // "batched multi-item closures across several commits before one shared reconciliation
          // commit are an established, legitimate pattern."
          gg22Refusal = [
            `BLOCKED (git-guard GG-22, plugin pipeline-core): an earlier commit changed ` +
              `${debtPaths.join(", ")}'s status without a matching ledger reconciliation since ` +
              `${lastReconcile || "repository start"}.`,
            "Commit any pending backlog/items/ status edits first (batching several closures into one commit is fine),",
            "then run: node plugins/pipeline-core/scripts/reconcile-backlog-ledger.mjs --activate",
            "then commit the resulting backlog/STATUS.md / backlog/index.json / backlog/transitions.ndjson changes last.",
          ];
        }
      }
    }
  } catch {
    // fail-open: guard is a safety net, not a prison (matches this file's existing discipline) --
    // any spawnSync error, timeout, or unexpected git output must never itself become a source
    // of an unrecoverable stuck repository.
  }
  if (gg22Refusal !== null) emit(2, gg22Refusal);
}

// ---- C28 RGC: a commit while a Goldfish runs (AC-108, PO decision 2026-11-10) -----------------------
// A native Goldfish's host commit fails when a commit touches its write scope while it runs. The commit that is about to be made is checked against the
// running dispatches' scopes (lib/running-goldfish-scope.mjs, shared with commit-pipeline-owned.mjs, which commits from Node and passes no Bash guard):
// inside a scope it is refused ONCE with the warning, until the message acknowledges the dispatch (`Concurrent-Goldfish: <id>`, the Elephant's own step,
// recorded in the commit); outside every scope it passes with the warning only. Fail-open: an unreadable state is "no running dispatch".
if (inspection.message !== null) {
  let running = null;
  let openCriticBlock = null;
  try {
    const root = resolve(projectDir);
    const run = (args) => { const r = spawnSync("git", ["-C", root, ...args], { encoding: "utf8", shell: false, timeout: 5000, env: ctxEnv }); return isSuccessfulSpawn(r) ? String(r.stdout ?? "") : null; };
    const paths = commitCommandPaths(tokenizeArgv(cmd), run);
    if (paths !== null) {
      running = runningGoldfishCommitNotice({ root, paths, message: inspection.message });
      openCriticBlock = openCriticRoundCommitRefusal({ root, commitPaths: paths, gitRun: run });
    }
  } catch { running = null; openCriticBlock = null; }
  if (running?.block) {
    emit(2, [`[git-guard] ${running.block}`, ...running.warnings.map((line) => `[git-guard] ${line}`)]);
  }
  if (openCriticBlock !== null) emit(2, openCriticBlock);
  for (const line of running?.warnings ?? []) notices.push(`[git-guard] ${line}`);
}

for (const rule of UNION_BLOCKERS) if (rule.re.test(normalizedC)) matched.push(rule);

for (const rule of RAW_BLOCKERS) if (rule.re.test(rawForQuoteRules)) matched.push(rule);

for (const rule of PRENORM_BLOCKERS) if (rule.re.test(c)) matched.push(rule);

for (const rule of EXTRA_BLOCKERS) if (rule.re.test(normalizedStripped)) matched.push(rule);

const recursiveDelete = recursiveDeleteFinding(cmd, { root: projectDir, cwd: toolCwd ?? ctxCwd, throwawayDirs: projectConfig?.throwawayDirs, guardConfigPath: guardConfigRelPath });

if (recursiveDelete) matched.push(recursiveDelete);

// PO decision 2026-11-10: the author answered in onboarding reaches the local Git config directly before the commit that needs it.
if (matched.length === 0 && /\bgit\s+commit\b/.test(normalizedC)) {
  try {
    const { applyHeldGitAuthor } = await import("../lib/held-git-author.mjs");
    // C72b R4: an adapter that ran out of budget during the import has already answered; the body must not write the author afterwards.
    if (ctx?.signal?.aborted) return;
    applyHeldGitAuthor(projectDir);
  } catch { /* fail-open like the rest of this guard: a commit is not stopped by the author step */ }
}

if (matched.length > 0) {
  // ADR-0079: hook-bypass rules protect the mechanism that evaluates every
  // other Git rule. Letting the same mechanism authorize its own removal is
  // circular, so these rules stop before token/signature override handling.
  const nonOverridable = matched.find((rule) => new Set(["GG-17", "GG-18", "GG-19", "GG-20"]).has(rule.id));
  if (nonOverridable) blockNonOverridable(nonOverridable);
  const overrideCoversAll = arming && !arming.malformed && matched.every((r) => r.id === arming.rule);
  // The signed-push route runs only where the token ritual is the ONLY thing standing
  // between a verified human approval and the push it names: GG-03 alone, no arming of any
  // kind in play. Anything else falls through to the mechanism below, unchanged.
  let signed = null;
  if (armingRaw === null && matched.every((r) => r.id === "GG-03")) {
    try {
      signed = await admitSignedPush({ commandText: cmd, projDir: projectDir, dirPair: { projectDir, anchorDir: projectDir }, stateRel: guardStateRelPath, inArm: inlineArm, appendFn: appendLedger, labelFn: ledgerLabel, routeHint: SIGNED_ROUTE_HINT, signal: ctx?.signal, env: ctxEnv });
    } catch {
      signed = { admitted: false, note: "Signed-approval route: refused (PUSH-PROOF-ROUTE-ERROR) — the admission path threw, so the rule stands." };
    }
  }
  // C72b R4: past the budget the body ends here, before its ledger appends and its refusal (the adapter has answered ETIMEDOUT already).
  if (ctx?.signal?.aborted) return;
  if (signed?.admitted) {
    emit(0, [
      `[git-guard] GG-03 lifted by a verified push approval (key ${signed.keyReference}) for candidate ${signed.forCommit} -> ${signed.destination}.`,
      `Audit: ${ledgerLabel()} (appended). No override token was armed or consumed.`,
      ...notices,
    ]);
  }
  if (signed) notices.push(signed.note);
  if (overrideCoversAll) {
    const target = overrideTarget({ projDir: projectDir, inArm: inlineArm, commandText: cmd });
    if (!target.ok) blockTargetBindingFailure(matched[0]);
    // Phoenix-governed repository: the target binding above is necessary but NOT
    // sufficient. Restored from 998a609:748-753 — an ADDITIONAL requirement layered on top
    // of the local consumption ledger below, never a replacement for it (2026-08-27 fix: it
    // used to `emit()`/exit here on success, so the ledger's per-command binding, retry
    // admission and TTL below were never reached for a Phoenix admission — this can now only
    // ADD to what the ledger below permits/refuses; every exit in this block is still
    // emit()'d, and a success here falls through instead of exiting). This block always
    // re-attempts consumption fresh rather than skipping on a would-be retry: the canonical
    // decision is single-use at its own layer, so a second presentation of the identical
    // command is refused right here by the decision's own disposition, before the local
    // ledger's retry admission is ever consulted.
    if (phoenixGovernedProject()) {
      const phoenix = phoenixAuthorityArming(arming.reason);
      const authorityReference = readPhoenixOverrideReference(phoenix.reference);
      if (!authorityReference) blockHumanAuthorityFailure(matched[0], "a closed Phoenix authority reference is required");
      const authorityFailure = consumePhoenixOverrideAuthority(authorityReference, arming.rule);
      if (authorityFailure) blockHumanAuthorityFailure(matched[0], authorityFailure);
      noteConsumedPhoenixAuthority(phoenix.reason);
    }
    const prior = findConsumption(arming.rule, arming.token, target);
    const armedAt = new Date();
    const commandSha256 = sha256(cmd);
    const candidateCommit = observedCandidateCommit(target);
    const retry = prior !== null
      && admitsRetry(prior, { commandSha256, candidateCommit, target, nowMs: armedAt.getTime() });
    if (prior && !retry) {
      blockOverrideConsumed(matched[0], prior);
    } else {
      // A retry never extends the window: the lifetime belongs to the FIRST admission.
      const expiresAt = retry
        ? prior.expiresAt
        : new Date(armedAt.getTime() + overrideArmingTtlSeconds() * 1000).toISOString();
      const appended = appendLedger({
        ts: armedAt.toISOString(),
        rule: arming.rule,
        token: arming.token,
        reason: arming.reason,
        command: cmd,
        commandSha256,
        candidateCommit,
        status: retry ? "retry" : "armed",
        expiresAt,
        targetSha256: target.sha256,
      }, target);
      if (appended) allowWithOverride(retry ? "retry" : "armed", expiresAt);
      else blockLedgerFailure(matched[0]);
    }
  } else {
    const blocking = arming && !arming.malformed ? (matched.find((r) => r.id !== arming.rule) ?? matched[0]) : matched[0];
    blockNormal(blocking);
  }
} else {
  if (arming?.malformed) {
    notices.push(`[git-guard] WARN: override malformed (${arming.reason}) -> ignored, rule evaluation unaffected.`);
  }
  if (notices.length > 0 && warnings.length === 0) {
    emit(1, notices);
  }
  if (warnings.length > 0) {
    emit(1, [
      ...notices,
      `[git-guard] WARN in ${configPath}: ${warnings.join("; ")}\n` +
        `Fail-open: command NOT blocked, union rules stayed active — but project denies may be missing. Fix the guard-config.`,
    ]);
  }
  exit(0);
}
}, input, ctx);
}

// C71 R3a: is this file the process entry? Node 24 answers it itself (import.meta.main); the path comparison of lib/entrypoint.mjs is the fallback only where that is
// undefined. Where neither can tell (no script path at all, or one that names no file) the hook must not exit 0 as if it had judged: the tail refuses.
const LAUNCHED_AS_HOOK = import.meta.main ?? isDirectInvocation(import.meta.url);
const LAUNCH_UNDETERMINED = import.meta.main === undefined && !LAUNCHED_AS_HOOK && !(typeof process.argv[1] === "string" && process.getBuiltinModule("node:fs").existsSync(process.argv[1]));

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
  process.stderr.write("BLOCKED (guard-git, plugin pipeline-core): GUARD-LAUNCH-UNDETERMINED: neither import.meta.main nor the script path says whether this file was started as a hook; it refuses instead of exiting 0 without judging.\n");
  process.exit(2);
}
