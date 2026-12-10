#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0
/**
 * guard-el01-tripwire — PreToolUse guard giving EL-01 a write-time tripwire.
 *
 * Plugin: pipeline-core (Agent-Pipeline). Backlog:
 * backlog/items/2026-08-08-el-01-has-no-in-session-tripwire.md. Canon:
 * roles/elephant.md EL-01 (no production code, no-risk-flag stage-0
 * exception only, ADR-0101) and EL-16 (delegate-first, execution phase).
 *
 * WHY THIS FILE EXISTS
 *   EL-01 was, until now, enforced only by review after the fact: commit
 *   trailers and dispatch records are inspected once the commits already
 *   exist (the mandatory authorship check at close). Commit `e7f6e96`
 *   (2026-08-08) showed the gap live -- an orchestrator-session commit to a
 *   test file, no `Dispatch:` trailer, no dispatch record, caught by a Critic
 *   two rounds later when the commit was already immutable. This hook makes
 *   the same rule a deterministic PreToolUse refusal instead of a disclosure.
 *
 * PO DECISION (2026-08-18, recorded in the backlog item above) settles the
 * two design questions the item explicitly deferred:
 *   1. Enforcement shape: REFUSE (hard block), matching the guard family's
 *      other hard-block guards (force-push/history-rewrite/protected-branch).
 *   2. Session-identity signal: trust the presence of an active, matching,
 *      currently-open dispatch record (a live `dispatch-record*.json` with
 *      `outcome: "in-progress"`, per the goldfish-task.md GF-09-D opening-act
 *      duty) rather than a self-asserted role string in a prompt. A dispatch
 *      record is existing, already machine-checked infrastructure -- not a
 *      new trust surface a prompt could forge.
 *
 * TRIGGER CONDITION -- risk class, not rigor
 *   EL-01's own stage-0 fast-path exception lists its criteria explicitly:
 *   (ADR-0101) at most 3 files and 60 changed lines, one concern, at most 25
 *   lines of production logic, no architecture/schema/public-API/guardrail-
 *   hook-CI/dependency/security-surface change, trivially git-revert-able,
 *   and no risk flag set -- "at any rigor level". Only the risk flag is a
 *   per-feature criterion. File count and diff
 *   size are also properties of the whole task's eventual diff, not of one
 *   PreToolUse call in isolation: a hook firing BEFORE an edit lands cannot
 *   know how many files or lines the finished task will touch. This hook
 *   therefore enforces the one criterion that both (a) is actually named by
 *   EL-01's exception and (b) is a per-FEATURE, not per-diff, static fact
 *   determinable at any single call: whether the active feature's Risk class
 *   is "high". This is a disclosed, deliberate narrowing -- see NOT COVERED.
 *
 *   Risk class is read from the active feature's spec "ID card" table (the
 *   same `| Risk class | high |` / `| Rigor level | 2 |` row pattern used
 *   across this repo's specs, e.g. specs/sprint-phoenix-epic/spec.md:5-6).
 *   `project/pipeline-state.json`'s `activeFeature` object itself carries only
 *   `{ id, planPath, phase }` -- no rigor/risk fields -- so the spec file is
 *   the actual machine-readable source, reached via the state's own
 *   `continuity.authority.spec.path` (sha256-bound authority reference) when
 *   `continuity.featureId` matches the active feature, falling back to the
 *   conventional sibling `spec.md` next to `activeFeature.planPath` (the
 *   PRD/spec co-location convention every current spec directory in this repo
 *   follows). Rigor is NOT extracted or used as a gating input, per the
 *   paragraph above.
 *
 * SOURCE PATH -- EL-01's own permitted set, as prefixes
 *   The backlog item spells out EL-01's permitted output set in exactly these
 *   words: "specs, plans, briefings, gate decisions, register/ADR entries,
 *   handover updates, backlog/items/". Concretely, as path prefixes:
 *     - `specs/`        -- specs, plans, PRDs, acceptance/design docs.
 *     - `docs/`         -- register (docs/state.md), ADRs (docs/adr/),
 *                          handover updates, most gate-decision records.
 *     - `backlog/items/`-- the narrow EL-01 wording, not the broader
 *                          `backlog/` guard-devplan.mjs exempts for its own
 *                          (different) gate.
 *     - `.claude/`       -- the state file itself, where some gate decisions
 *                          are recorded (mirrors guard-devplan.mjs's own
 *                          default exemption for the same reason).
 *   A `dispatch-record*.json` write is ALSO exempt regardless of location:
 *   it is not production code (EL-01's own subject), it is a process/ledger
 *   artifact analogous to a handover update, and exempting it is what lets
 *   the trust mechanism bootstrap -- a dispatched Goldfish's OWN first act
 *   (GF-09-D) is writing this exact file, before any matching record yet
 *   exists on disk to admit that very write.
 *
 * DISPATCH-RECORD MATCH -- "genuine, independently-checkable artifact",
 * never a prompt self-assertion
 *   A candidate file is named `dispatch-record.json` or
 *   `dispatch-record-<anything>.json` (case-insensitive), found by a bounded
 *   recursive walk of the project root (dispatch records are written at a
 *   per-briefing-chosen path -- this repo alone has live examples at the
 *   root, e.g. `dispatch-record.json`, and nested, e.g.
 *   `plugins/pipeline-core/scripts/dispatch-record.json` -- so a fixed single
 *   location would miss real records). It counts as ADMITTING evidence only
 *   when it is valid JSON, an object, and carries every field the
 *   goldfish-task.md GF-09-D opening-act duty requires with the right shape
 *   (`taskId`/`dispatcher`/`outcome` non-empty strings, `rulesetSha` matching
 *   the 64-hex-digit SHA-256 shape, `log` an array) AND `outcome ===
 *   "in-progress"` -- the exact value GF-09-D specifies for the opening write,
 *   before any terminal outcome ("passed"/"failed"/"stopped"/...) closes it.
 *   A single ad hoc `{"outcome":"in-progress"}` does not pass this: the
 *   forger has to reconstruct the whole real shape, a materially higher bar
 *   than a prompt-level role claim, though (see NOT COVERED) not a
 *   cryptographic proof.
 *
 * NOT COVERED (gate honesty, QG-05) -- a tripwire, not a sandbox, same
 * accepted trade-off guard-testpath.mjs/guard-git.mjs already name for
 * themselves
 *   - File-count/diff-size/test-exclusion, the other stage-0 criteria: not
 *     checkable per single PreToolUse call (see TRIGGER CONDITION). A task
 *     that is properly risk-flagged is caught regardless; a task that should
 *     have been risk-flagged and was not is a triage error this hook cannot
 *     see (same class of gap the manifest/state read-only philosophy accepts
 *     everywhere else in this guard family).
 *   - The dispatch-record match does not bind to THIS session specifically
 *     (no session_id capture exists in the dispatch-record schema today, and
 *     adding one is a schema/template change outside this hook's scope) --
 *     it binds to "some dispatch is genuinely open right now", which is the
 *     PO-adopted signal. A determined orchestrator session could still write
 *     during a real Goldfish's open window without this hook telling the two
 *     apart. Guards bind agents, not humans engineering an elaborate forgery;
 *     the after-the-fact authorship check (EL-01's existing enforcement)
 *     remains the backstop this hook does not replace, only precedes.
 *   - Plain shell writes (redirects from Bash/PowerShell) are not seen here
 *     either -- same accepted gap guard-testpath.mjs already documents for
 *     itself, for the same reason (hooks.json routes Bash/PowerShell through
 *     guard-git.mjs only).
 *   - No audited human-guard-override escape hatch is offered by this guard.
 *     Unlike guard-testpath.mjs/guard-push.mjs, the sanctioned resolution to
 *     a block here is not "override the guard" -- it is "do the correct
 *     thing", which is always available and no harder than the blocked
 *     action: dispatch a Goldfish (`templates/prompts/goldfish-task.md`,
 *     EL-05). Offering a self-service override on a no-production-code rule
 *     would let the orchestrator clear its own gate, which is exactly the
 *     failure this hook exists to close.
 *
 * MECHANICS: stdin = `{ tool_name, tool_input: { file_path | notebook_path,
 * ... } }` (PreToolUse contract). Wired via
 * plugins/pipeline-core/hooks/hooks.json, matcher `Edit|Write|NotebookEdit`
 * (this file's own registration follows the file's documented WRITE-TOOL
 * COVERAGE invariant, not a narrower Edit|Write-only matcher -- a .ipynb cell
 * is as much a source path as a .mjs file, and this repo already paid once
 * for a matcher that silently missed NotebookEdit).
 *
 * EXIT SEMANTICS (shared with the guard family): 0 allow · 2 block (stderr reason
 * naming the cause and one repair).
 *   ABSENT evidence exits 0 (nothing to enforce): not a governed repository; no
 *   state file; no active feature; a low or medium (or unclassified) risk class;
 *   a path outside the project root or under EL-01's permitted set; unparseable
 *   hook input or an input with no write target (tool-write-target.mjs: "a guard
 *   is a safety net for the paths it can see").
 *   EVIDENCE THAT IS PRESENT BUT CANNOT BE EVALUATED fails CLOSED (PO decision D86,
 *   2026-10-22 -- "EL-01 tripwire fails open ... fixed"): a state file that is
 *   corrupt, not an object or unreadable; an activeFeature that is present but
 *   malformed; a spec path that cannot be resolved or a spec that cannot be read;
 *   a Risk class row whose value is outside low/medium/high. Each is treated as the
 *   risk flag being set, so the write is refused unless an open dispatch record
 *   admits it, and the refusal carries `Cause:` and `Repair:` lines. While the
 *   state file itself is the unevaluable thing, a write to that one file is admitted
 *   so the repair is runnable. (This replaces the earlier exit 1 / "skipped
 *   (fail-open)" WARN for an invalid state file.)
 *
 * KNOWN OPEN (reported, not changed here): the dispatch-record signal is not
 * bound to the calling session or path (see NOT COVERED); a spec with NO Risk
 * class row at all still reads as "not risk-flagged" (8 of 11 live specs carry no
 * such row, so refusing on absence needs a backfill decision first).
 *
 * VERIFY: node plugins/pipeline-core/hooks/guard-el01-tripwire.test.mjs
 */
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, isAbsolute, join, posix, relative, resolve } from "node:path";

import {
  LEGACY_STATE,
  NEUTRAL_STATE,
  resolveProjectAuthorityPaths,
} from "../lib/project-authority.mjs";
import { DISPATCH_RECORD_BASENAME, EXEMPT_PREFIXES, STAGE0_MAX_FILES, STAGE0_MAX_LINES, isApprovedMiniImplementationState, isStage0ExemptPath } from "../lib/stage0-commit-footprint.mjs";
import { writeTargetPath } from "../lib/tool-write-target.mjs";
import { observeGovernanceScope } from "../lib/governance-scope.mjs";
import { isDirectInvocation as isGovernanceHookEntry } from "../lib/entrypoint.mjs";
// Repository admission precedes hook input hardening and all governed effects.
// C71 R3a: is this file the process entry? Node 24 answers it itself (import.meta.main); the path comparison of lib/entrypoint.mjs is the fallback only where that is
// undefined. Where neither can tell (no script path at all, or one that names no file) the hook must not exit 0 as if it had judged: the tail refuses.
const LAUNCHED_AS_HOOK = import.meta.main ?? isGovernanceHookEntry(import.meta.url);
const LAUNCH_UNDETERMINED = import.meta.main === undefined && !LAUNCHED_AS_HOOK && !(typeof process.argv[1] === "string" && process.getBuiltinModule("node:fs").existsSync(process.argv[1]));
if (LAUNCHED_AS_HOOK && !observeGovernanceScope({ rootDir: process.env.CLAUDE_PROJECT_DIR ?? process.cwd() }).requiresEnforcement) process.exit(0);


// C68 D2: the ADR-0101 exempt-path rule and bound live in lib/stage0-commit-footprint.mjs (the commit-msg hook uses them too).
const SKIP_DIR = /^(?:\.|node_modules$|coverage$|dist$|build$)/;
const SHA256 = /^[a-f0-9]{64}$/i;
const MAX_WALK_ENTRIES = 200000; // defensive cap; see header NOT COVERED

function normalize(p) {
  return String(p ?? "").replace(/\\/g, "/").toLowerCase();
}

/** Active feature's own Risk-class row from its spec "ID card" table, if resolvable. */
function resolveSpecPath(state) {
  const feature = state?.activeFeature;
  if (!feature || typeof feature !== "object" || typeof feature.id !== "string" || feature.id === "") return null;
  const continuity = state?.continuity;
  if (continuity && typeof continuity === "object" && continuity.featureId === feature.id) {
    const specAuthority = continuity?.authority?.spec;
    if (specAuthority && typeof specAuthority === "object"
      && typeof specAuthority.path === "string" && specAuthority.path !== "") {
      return specAuthority.path;
    }
  }
  return planSiblingSpecPath(feature);
}

/** spec.md beside the feature's planPath, or null when planPath has no directory. */
function planSiblingSpecPath(feature) {
  if (typeof feature?.planPath === "string" && feature.planPath !== "") {
    const parts = feature.planPath.split("/");
    parts.pop();
    if (parts.length > 0) return `${parts.join("/")}/spec.md`;
  }
  return null;
}

const RISK_VOCABULARY = new Set(["low", "medium", "high"]);

/** Markdown emphasis and code-span marks are presentation, not part of a cell's meaning. */
function stripMarkup(cell) {
  return String(cell ?? "").replace(/[*_`]/g, "").trim();
}

/**
 * The first `| Risk class | <value> |` row of the spec's ID card.
 *   { kind: "low" | "medium" | "high" }  a classified feature (templates/spec.md vocabulary)
 *   { kind: "absent" }                   no row, or a value with no leading word (an unfilled
 *                                        template placeholder): the author never classified it
 *   { kind: "unrecognized", value }      a row whose leading word is outside the vocabulary
 * Emphasis marks around the label or the value (`**Risk class**`, `**high**`, `high`) are
 * ignored: a row that plainly says high must not read as "no row" because of its styling.
 */
function readRiskRow(specText) {
  for (const line of String(specText).split(/\r?\n/)) {
    const cells = /^\s*\|([^|]*)\|([^|]*)\|/.exec(line);
    if (!cells || stripMarkup(cells[1]).toLowerCase() !== "risk class") continue;
    const value = stripMarkup(cells[2]);
    const word = /^[a-z]+/i.exec(value);
    if (!word) return { kind: "absent" };
    const lowered = word[0].toLowerCase();
    return RISK_VOCABULARY.has(lowered)
      ? { kind: lowered }
      : { kind: "unrecognized", value: value.slice(0, 40) };
  }
  return { kind: "absent" };
}

function isValidDispatchRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    && typeof value.taskId === "string" && value.taskId !== ""
    && typeof value.rulesetSha === "string" && SHA256.test(value.rulesetSha)
    && typeof value.dispatcher === "string" && value.dispatcher !== ""
    && typeof value.outcome === "string" && value.outcome !== ""
    && Array.isArray(value.log);
}

/**
 * Bounded DFS for an active, matching, currently-open dispatch record
 * anywhere under the project root. Symlinked directories are naturally
 * skipped (Dirent.isDirectory() reflects the raw dirent type, not the
 * symlink target, so a symlink never recurses -- no cycle guard needed).
 */
function findOpenDispatchRecord(rootDir) {
  const stack = [rootDir];
  let visited = 0;
  while (stack.length > 0) {
    const dir = stack.pop();
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      continue; // unreadable dir -- skip, not a reason to crash the guard
    }
    for (const entry of entries) {
      if (++visited > MAX_WALK_ENTRIES) return null;
      if (entry.isDirectory()) {
        if (SKIP_DIR.test(entry.name)) continue;
        stack.push(join(dir, entry.name));
        continue;
      }
      if (!entry.isFile() || !DISPATCH_RECORD_BASENAME.test(entry.name)) continue;
      let parsed;
      try {
        parsed = JSON.parse(readFileSync(join(dir, entry.name), "utf8"));
      } catch {
        continue; // unreadable/invalid record -- not admitting evidence
      }
      if (isValidDispatchRecord(parsed) && parsed.outcome === "in-progress") {
        return { path: join(dir, entry.name), taskId: parsed.taskId };
      }
    }
  }
  return null;
}

/**
 * The rule body (ADR-0127 Decision 2: exit-shim extraction, no rule edit). Never exits the process and never reads fd 0: the
 * PreToolUse dispatcher calls it in-process, the direct entry below calls it with the parsed stdin. `input` is the parsed payload
 * (null when unparseable, which no tool target can be read from: fail-open). `ctx` = `{ env, cwd }`, defaulting to the process's own.
 * What the body printed on stdout and stderr is returned instead of written, in the order it was produced.
 * @returns {{ exitCode: 0|1|2, stdout: string, stderr: string }}
 */
export function evaluatePreToolUse(input, ctx = {}) {
  const env = ctx.env ?? process.env;
  const cwd = ctx.cwd ?? process.cwd();
  let stdout = "";
  let stderr = "";
  const errOut = (text) => { stderr += text; };
  const done = (exitCode) => ({ exitCode, stdout, stderr });

  function emit(code, lines) {
    errOut(lines.filter(Boolean).join("\n") + "\n");
    return done(code);
  }


  // ---- read tool input (fail-open) --------------------------------------------------
  let filePath = "";
  let parsedInput = null;
  try {
    parsedInput = input;
    filePath = writeTargetPath(parsedInput?.tool_input, String(parsedInput?.tool_name ?? ""));
  } catch {
    return done(0); // fail-open: guard is a safety net, not a prison
  }
  if (!filePath) return done(0);
  // Authenticated subagent / dispatched worker carriers (set by the runner adapters or Claude host payload / subagent transcript layout).
  // On Codex, codex-pretool-guard.mjs sets PIPELINE_SUBAGENT_CALL="1" for bound workers and "0" for orchestrator/unbound workers;
  // on Claude Code, hooks.json invokes this hook directly (PIPELINE_SUBAGENT_CALL unset) and the Claude host attaches `agent_id`
  // and `agent_type` only on dispatched subagent PreToolUse payloads (never on the parent orchestrator), even when `transcript_path`
  // does not contain `/subagents/`.
  const explicitSubagentEnv = env.PIPELINE_SUBAGENT_CALL;
  const isClaudeHostSubagent = explicitSubagentEnv !== "0"
    && (
      (typeof parsedInput?.agent_id === "string" && parsedInput.agent_id.trim() !== "")
      || (typeof parsedInput?.agent_type === "string" && /^(?:pipeline-core:)?goldfish-(?:implementor|mechanic|deep)$/u.test(parsedInput.agent_type.trim()))
    );
  if (
    explicitSubagentEnv === "1"
    || isClaudeHostSubagent
    || (typeof parsedInput?.native_child_cwd === "string" && parsedInput.native_child_cwd !== "")
    || /[\\/]subagents[\\/]/u.test(String(parsedInput?.transcript_path ?? ""))
  ) {
    return done(0);
  }

  const projectDir = env.CLAUDE_PROJECT_DIR || cwd;

  // ---- resolve absolute file_path against the project root, traversal-hardened -------
  // Same technique as guard-devplan.mjs (see that file's header for the full rationale):
  // slashify -> posix.normalize() BEFORE the prefix match, so a `..`/`.` traversal segment
  // cannot walk a candidate back under an exempt prefix as a raw string while resolving
  // outside it once collapsed, identically on every host OS.
  let relPath = filePath;
  if (isAbsolute(filePath)) {
    const rel = relative(projectDir, filePath);
    const relSlashes = rel.replace(/\\/g, "/");
    const outsideRoot = rel === ".." || relSlashes.startsWith("../") || isAbsolute(rel);
    if (outsideRoot) return done(0); // not this project's file -- allow unconditionally
    relPath = rel;
  }
  relPath = posix.normalize(relPath.replace(/\\/g, "/"));
  const normalizedPath = normalize(relPath);
  const baseName = relPath.split("/").pop() ?? "";

  // Detect nested git checkouts inside scratch/ (e.g. scratch/agent-out/<slice>/clone/...) so Stage-0 / EL-01 cannot be bypassed via scratch clones.
  let nestedGitRoot = null;
  if (normalizedPath.startsWith("scratch/")) {
    const scratchRoot = resolve(projectDir, "scratch");
    let cursor = dirname(resolve(projectDir, relPath));
    while (cursor.startsWith(scratchRoot) && cursor.length > scratchRoot.length) {
      if (existsSync(join(cursor, ".git"))) {
        nestedGitRoot = cursor;
        break;
      }
      const parent = dirname(cursor);
      if (parent === cursor) break;
      cursor = parent;
    }
  }
  const evalDir = nestedGitRoot ?? projectDir;
  const evalRelPath = nestedGitRoot
    ? posix.normalize(relative(nestedGitRoot, resolve(projectDir, relPath)).replace(/\\/g, "/"))
    : relPath;
  const normalizedEvalPath = normalize(evalRelPath);
  const evalBaseName = evalRelPath.split("/").pop() ?? "";

  function estimateIncomingDeltaLines(toolName, toolInput) {
    if (env.PIPELINE_APPLY_PATCH_LINES !== undefined) {
      const n = Number.parseInt(env.PIPELINE_APPLY_PATCH_LINES, 10);
      return Number.isFinite(n) && n >= 0 ? n : 0;
    }
    const name = String(toolName ?? "");
    const inp = toolInput && typeof toolInput === "object" ? toolInput : {};
    if (name === "Write") {
      const text = String(inp.content ?? inp.CodeContent ?? "");
      return text === "" ? 0 : text.split(/\r?\n/).length;
    }
    const oldLines = String(inp.old_string ?? inp.TargetContent ?? "").split(/\r?\n/).filter((l) => l !== "");
    const newLines = String(inp.new_string ?? inp.ReplacementContent ?? "").split(/\r?\n/).filter((l) => l !== "");
    const counts = new Map();
    for (const line of oldLines) counts.set(line, (counts.get(line) ?? 0) + 1);
    let shared = 0;
    for (const line of newLines) {
      const c = counts.get(line) ?? 0;
      if (c > 0) { shared++; counts.set(line, c - 1); }
    }
    return (oldLines.length - shared) + (newLines.length - shared);
  }

  function measureStage0Footprint(rootDir, targetRelPath, toolName, toolInput) {
    const touched = new Set();
    const normalizedTarget = posix.normalize(targetRelPath.replace(/\\/g, "/"));
    if (!isStage0ExemptPath(normalizedTarget, { allowPlainScratch: true })) touched.add(normalizedTarget);
    if (env.PIPELINE_APPLY_PATCH_PATHS) {
      try {
        for (const raw of JSON.parse(env.PIPELINE_APPLY_PATCH_PATHS)) {
          const rawStr = String(raw ?? "");
          let relCandidate = rawStr;
          if (isAbsolute(rawStr)) {
            const rel = relative(rootDir, rawStr);
            const relSlashes = rel.replace(/\\/g, "/");
            if (rel === "" || rel === ".." || relSlashes.startsWith("../") || isAbsolute(rel)) continue;
            relCandidate = rel;
          }
          const clean = posix.normalize(relCandidate.replace(/\\/g, "/"));
          if (!isStage0ExemptPath(clean, { allowPlainScratch: true })) touched.add(clean);
        }
      } catch { /* ignore malformed env */ }
    }
    let gitDiffLines = 0;
    const targetAlreadyDirty = new Set();
    if (existsSync(join(rootDir, ".git"))) {
      const st = spawnSync("git", ["-C", rootDir, "status", "--porcelain", "-uall"], { encoding: "utf8", timeout: 3_000 });
      if (st.status === 0 && st.stdout) {
        for (const rawLine of st.stdout.split(/\r?\n/)) {
          if (rawLine.length < 4) continue;
          const code = rawLine.slice(0, 2);
          let entryPath = rawLine.slice(3).trim();
          const arrow = entryPath.indexOf(" -> ");
          if (arrow >= 0) entryPath = entryPath.slice(arrow + 4).trim();
          entryPath = entryPath.replace(/^"|"$/g, "");
          const clean = posix.normalize(entryPath.replace(/\\/g, "/"));
          if (isStage0ExemptPath(clean, { allowPlainScratch: true })) continue;
          const lowerClean = clean.toLowerCase();
          if (code === "??" && lowerClean !== normalizedTarget.toLowerCase()
            && (lowerClean === "node_modules" || lowerClean.startsWith("node_modules/") || lowerClean.includes("/node_modules/") || lowerClean.endsWith("/node_modules"))) {
            continue;
          }
          touched.add(clean);
          targetAlreadyDirty.add(clean);
          if (code === "??") {
            try {
              const abs = join(rootDir, clean);
              const sz = statSync(abs).size;
              if (sz > 64 * 1024) gitDiffLines += STAGE0_MAX_LINES + 1;
              else gitDiffLines += readFileSync(abs, "utf8").split(/\r?\n/).length;
            } catch { /* ignore */ }
          }
        }
      }
      let numstat = spawnSync("git", ["-C", rootDir, "diff", "HEAD", "--numstat"], { encoding: "utf8", timeout: 3_000 });
      if (numstat.status !== 0) {
        numstat = spawnSync("git", ["-C", rootDir, "diff", "--numstat"], { encoding: "utf8", timeout: 3_000 });
      }
      if (numstat.status === 0 && numstat.stdout) {
        for (const rawLine of numstat.stdout.split(/\r?\n/)) {
          const parts = rawLine.split("\t");
          if (parts.length < 3) continue;
          const clean = posix.normalize(parts.slice(2).join("\t").trim().replace(/\\/g, "/"));
          if (isStage0ExemptPath(clean, { allowPlainScratch: true })) continue;
          const add = Number.parseInt(parts[0], 10);
          const del = Number.parseInt(parts[1], 10);
          if (Number.isFinite(add)) gitDiffLines += add;
          if (Number.isFinite(del)) gitDiffLines += del;
        }
      }
    }
    const incoming = estimateIncomingDeltaLines(toolName, toolInput);
    return { files: touched.size, lines: gitDiffLines + incoming, touched: [...touched].sort() };
  }

  // ---- exemptions: EL-01's own permitted set, plus the bootstrap exemption -----------
  if (DISPATCH_RECORD_BASENAME.test(evalBaseName)) return done(0);
  if (EXEMPT_PREFIXES.some((prefix) => normalizedEvalPath.startsWith(normalize(prefix)))) return done(0);

  // ---- state: nothing to enforce is allowed; evidence that cannot be read is not --------
  // PO decision D86 (2026-10-22): the tripwire must not fail open on conditions it cannot
  // evaluate. The line it draws: ABSENT evidence (no state file, no active feature, a low or
  // medium risk class) means there is nothing to enforce and exits 0, unchanged; evidence that
  // IS there but cannot be read or interpreted (a corrupt state file, a malformed activeFeature,
  // an unresolvable or unreadable spec, a risk row outside the vocabulary) is treated as the
  // risk flag being set, so the write is refused unless an open dispatch record admits it --
  // the same outcome as a feature that is plainly risk class high.
  const projectAuthority = resolveProjectAuthorityPaths({ rootDir: projectDir });
  const stateRel = projectAuthority.status === "ready"
    ? projectAuthority.state
    : (existsSync(join(projectDir, NEUTRAL_STATE)) ? NEUTRAL_STATE : LEGACY_STATE);
  const statePath = join(projectDir, stateRel);

  /** Set when the guard cannot evaluate its evidence: { cause, repair, selfRepairable? }. */
  let unevaluable = null;
  let state;
  let feature;
  let specPath = null;
  let riskClass = null;
  let boundSpecUnreadable = false;

  let stateRaw;
  try {
    stateRaw = readFileSync(statePath, "utf8");
  } catch (e) {
    // No state file at all means no active feature: nothing to enforce yet. Any other failure
    // (EISDIR, EACCES, ...) means the file is there and unreadable -- not the same thing.
    if (e?.code === "ENOENT" || e?.code === "ENOTDIR") return done(0);
    unevaluable = {
      cause: `the state file ${stateRel} exists but cannot be read (${e?.code ?? "read error"})`,
      repair: `make ${stateRel} a readable file holding valid pipeline state JSON (restore the last committed copy with "git show HEAD:${stateRel}" as the reference), then retry.`,
      selfRepairable: true,
    };
  }
  if (!unevaluable) {
    try {
      state = JSON.parse(stateRaw);
    } catch (e) {
      unevaluable = {
        cause: `the state file ${stateRel} contains invalid JSON (${String(e.message).slice(0, 120)})`,
        repair: `fix the JSON syntax in ${stateRel}, or restore the last committed copy ("git show HEAD:${stateRel}" prints it); a write to that one file is admitted while the tripwire cannot evaluate it, then retry.`,
        selfRepairable: true,
      };
    }
  }
  if (!unevaluable && (state === null || typeof state !== "object" || Array.isArray(state))) {
    unevaluable = {
      cause: `the state file ${stateRel} is not a JSON object`,
      repair: `replace ${stateRel} with the pipeline state object ("git show HEAD:${stateRel}" prints the last committed copy); a write to that one file is admitted while the tripwire cannot evaluate it, then retry.`,
      selfRepairable: true,
    };
  }

  if (!unevaluable) {
    feature = state.activeFeature;
    if (feature === undefined || feature === null) {
      return done(0); // no active feature -- nothing to enforce
    }
    if (typeof feature !== "object" || Array.isArray(feature) || typeof feature.id !== "string" || feature.id === "") {
      unevaluable = {
        cause: `activeFeature in ${stateRel} is present but malformed (it must be an object with a non-empty string id)`,
        repair: `restore a well-formed activeFeature in ${stateRel} through the pipeline-state writer, or close the feature (close-feature) if it is finished; a write to that one file is admitted while the tripwire cannot evaluate it, then retry.`,
        selfRepairable: true,
      };
    }
  }

  // ---- risk class: the one EL-01 stage-0 criterion resolvable per-call (see header) --
  if (!unevaluable) {
    specPath = resolveSpecPath(state);
    if (!specPath) {
      unevaluable = {
        cause: `the spec path of feature "${feature.id}" cannot be resolved (no continuity.authority.spec.path and no planPath with a directory)`,
        repair: `give the feature a planPath whose directory holds a spec.md with a "| Risk class | low, medium or high |" row (for example specs/${feature.id}/prd.md beside specs/${feature.id}/spec.md), then retry. Writes under specs/ are admitted.`,
      };
    }
  }
  if (!unevaluable) {
    let specText;
    try {
      specText = readFileSync(resolve(projectDir, specPath), "utf8");
    } catch (e) {
      boundSpecUnreadable = true;
      const siblingPath = e?.code === "ENOENT" ? planSiblingSpecPath(feature) : null;
      if (siblingPath && siblingPath !== specPath) {
        try {
          specText = readFileSync(resolve(projectDir, siblingPath), "utf8");
          specPath = siblingPath; // bound spec missing: the planPath-sibling spec decides the risk class
        } catch { /* fall through to unevaluable */ }
      }
      if (specText === undefined) {
        unevaluable = {
          cause: `the spec ${specPath} of feature "${feature.id}" cannot be read (${e?.code ?? "read error"})`,
          repair: `create or restore ${specPath} with a "| Risk class | low, medium or high |" row in its ID card, or rebind the feature's continuity.authority.spec.path (or planPath) to where the spec now lives (a half-moved feature directory), then retry. Writes under specs/ and scratch/ are admitted meanwhile.`,
        };
      }
    }
    if (!unevaluable) {
      const row = readRiskRow(specText);
      if (row.kind === "unrecognized") {
        unevaluable = {
          cause: `the Risk class row of ${specPath} says "${row.value.replace(/[^\x20-\x7e]/g, "?")}", which is not low, medium or high`,
          repair: `set the Risk class row of ${specPath} to low, medium or high (templates/spec.md; when in doubt: higher), then retry. Writes under specs/ are admitted.`,
        };
      } else {
        riskClass = row.kind;
      }
    }
  }

  if (!unevaluable && riskClass !== "high") {
    // Plain non-clone scratch/ orchestration files (briefings, request packets, scratch notes) are exempt when risk !== high.
    if (nestedGitRoot === null && normalizedPath.startsWith("scratch/")) return done(0);
    // C80 PO decision: approved `mini` profile in implementation exempts direct Elephant edits from the Stage-0 file/line cap.
    if (nestedGitRoot === null && isApprovedMiniImplementationState(state)) return done(0);
    const footprint = measureStage0Footprint(evalDir, evalRelPath, parsedInput?.tool_name, parsedInput?.tool_input);
    if (footprint.files <= STAGE0_MAX_FILES && footprint.lines <= STAGE0_MAX_LINES) {
      return done(0); // Within ADR-0101 Stage-0 fast-path bounds (<= 3 non-exempt files and <= 60 changed lines)
    }
    const openForStage0 = findOpenDispatchRecord(evalDir) || (evalDir !== projectDir ? findOpenDispatchRecord(projectDir) : null);
    if (openForStage0) return done(0);
    return emit(2, [
      `BLOCKED (guard-el01-tripwire, plugin pipeline-core): GUARD-EL01-STAGE0-EXCEEDED: orchestrator-session write exceeds the EL-01 Stage-0 fast-path bounds (ADR-0101: at most ${STAGE0_MAX_FILES} non-exempt files and ${STAGE0_MAX_LINES} changed lines).`,
      `Feature: "${feature.id}" (risk class: ${riskClass ?? "absent"}, spec: ${specPath})`,
      `File: ${filePath} (Current edit: ${filePath})${nestedGitRoot ? ` (nested checkout: ${evalDir})` : ""}`,
      `Measured Stage-0 footprint: Accumulated uncommitted Stage-0 footprint (including this edit): ${footprint.files} non-exempt file(s) (${footprint.touched.slice(0, 5).join(", ")}), ${footprint.lines} changed line(s) (limits: <=${STAGE0_MAX_FILES} files, <=${STAGE0_MAX_LINES} lines).`,
      `Sanctioned route: dispatch a Goldfish worker (templates/prompts/goldfish-task.md, EL-05 / EL-16) instead of editing multi-file or >60-line changes directly in Elephant.`,
    ]);
  }

  // The one write that must stay possible while the state file is unreadable is the repair of
  // that file itself: refusing it would make the refusal unrepairable by the agent.
  if (unevaluable?.selfRepairable && normalizedPath === normalize(posix.normalize(stateRel.replace(/\\/g, "/")))) {
    return done(0);
  }

  // A scratch/ write is admitted ONLY while the bound spec is unreadable (half-moved feature
  // directory): the rebind is staged there. A readable risk-high spec keeps the tripwire.
  // normalizedPath is posix-normalized above, so scratch/../src/x cannot pass this prefix test.
  if (boundSpecUnreadable && normalizedPath.startsWith("scratch/")) return done(0);

  // ---- dispatch-record match: the PO-adopted, independently-checkable signal ---------
  const openRecord = findOpenDispatchRecord(evalDir) || (evalDir !== projectDir ? findOpenDispatchRecord(projectDir) : null);
  if (openRecord) return done(0);

  // ---- verdict ------------------------------------------------------------------------
  const NO_RECORD_LINES = [
    `No active, matching, currently-open dispatch record (dispatch-record*.json, outcome ` +
      `"in-progress") was found anywhere under the project root -- this write cannot be tied to ` +
      `a dispatched Goldfish.`,
    `Sanctioned route: dispatch a Goldfish from templates/prompts/goldfish-task.md (EL-05); its ` +
      `opening act (GF-09-D) creates exactly the dispatch-record*.json this guard looks for.`,
  ];
  if (unevaluable) {
    return emit(2, [
      `BLOCKED (guard-el01-tripwire, plugin pipeline-core): orchestrator-session write to a ` +
        `source path while the EL-01 risk flag cannot be evaluated.`,
      `Cause: ${unevaluable.cause}.`,
      `File: ${filePath}`,
      `Why: the tripwire fails closed (PO decision D86) when it cannot read the evidence it ` +
        `enforces on; an unevaluable risk flag is treated as set, so the no-risk-flag ` +
        `stage-0 exception (EL-01, roles/elephant.md) is unavailable until the evidence is readable.`,
      `Repair: ${unevaluable.repair}`,
      ...NO_RECORD_LINES,
    ]);
  }
  return emit(2, [
    `BLOCKED (guard-el01-tripwire, plugin pipeline-core): orchestrator-session write to a ` +
      `source path while a risk-flagged feature is active.`,
    `Feature: "${feature.id}" (risk class: ${riskClass}, spec: ${specPath})`,
    `File: ${filePath}`,
    `Why: EL-01 (roles/elephant.md) forbids the Elephant from writing production code outside ` +
      `the narrow no-risk-flag stage-0 fast path; this feature's risk flag is set, so ` +
      `that exception is categorically unavailable.`,
    ...NO_RECORD_LINES,
  ]);
}

// ---- direct entry: the host starts this file as its own process (Codex and Antigravity too) -----------------------------
if (LAUNCHED_AS_HOOK) {
  let input;
  try {
    input = JSON.parse(readFileSync(0, "utf8"));
  } catch {
    process.exit(0); // fail-open: guard is a safety net, not a prison
  }
  const verdict = evaluatePreToolUse(input);
  if (verdict.stdout !== "") process.stdout.write(verdict.stdout);
  if (verdict.stderr !== "") process.stderr.write(verdict.stderr);
  process.exit(verdict.exitCode);
} else if (LAUNCH_UNDETERMINED) {
  process.stderr.write("BLOCKED (guard-el01-tripwire, plugin pipeline-core): GUARD-LAUNCH-UNDETERMINED: neither import.meta.main nor the script path says whether this file was started as a hook; it refuses instead of exiting 0 without judging.\n");
  process.exit(2);
}
