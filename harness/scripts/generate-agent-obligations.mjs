#!/usr/bin/env node
// SPDX-License-Identifier: SUL-1.0
/**
 * Generate `templates/prompts/agent-obligations.md` from the guards themselves.
 *
 * WHY THIS EXISTS. Measured on 2026-08-08:
 *
 *   rg -c 'one simple command|closed shell grammar|GUARD-PARSE-UNSUPPORTED' \
 *      plugins/pipeline-core/agents templates/prompts roles
 *   → zero hits
 *
 * The rules every dispatch is judged by appeared in no artifact any dispatch
 * reads. Agents learned them by being refused, and a refusal written for a
 * different reader costs a retry, and every retry spends a tool use from the
 * budget that is also the stop condition. Three dispatches in one block burned
 * 50+ tool uses that way; one delivered nothing at all.
 *
 * WHY GENERATED RATHER THAN WRITTEN. The obvious fix — write the rules into the
 * dispatch template — is the defect this repository has already been bitten by
 * twice: a hand-written second copy of a rule a component owns drifts from it,
 * and nothing catches the drift. So the document is produced from the sources at
 * generation time, committed (agents read a file, not a program), and
 * `generate-agent-obligations.test.mjs` regenerates in memory and asserts byte
 * equality. Add a protected path to `guard-config.json` and that suite goes red
 * until this generator runs again.
 *
 * WHAT IS DERIVED, AND WHAT IS NOT. Derived: the protected-path table (from
 * `project/guard-config.json`), the draft-phase write prefixes (from
 * `guard-devplan.mjs`'s exported constant), the `&&` chain bound in section 1
 * (from `grammar-denials.mjs`'s exported `MAX_AND_CHAIN_SEGMENTS`), the admitted `Dispatch:` forms of
 * section 6 (from `commit-message-policy.mjs`'s exported `ADMITTED_DISPATCH_FORMS`), the gate-strength shell exemption
 * (from `guard-lifecycle-ready.mjs`'s exported table), and the admitted/refused
 * command shapes (MEASURED by asking the guard's own exported predicates, not by
 * restating its documentation). Hand-maintained lines are marked as such in the
 * output itself, with the reason — an honestly marked one is acceptable, a
 * silent one is the defect.
 *
 * Usage:
 *   node harness/scripts/generate-agent-obligations.mjs            # write the document
 *   node harness/scripts/generate-agent-obligations.mjs --stdout   # print, write nothing
 *   node harness/scripts/generate-agent-obligations.mjs --root <dir>  # derive from another checkout (used by the drift test)
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { isDirectInvocation } from "../../plugins/pipeline-core/lib/entrypoint.mjs";
import { DEFAULT_EXEMPT_PREFIXES } from "../../plugins/pipeline-core/lib/guard-devplan-policy.mjs";
import {
  GATE_STRENGTH_SHELL_READ_ONLY_SCRIPTS,
  isReadOnlyDiagnosticCommand,
  retryActionsForDeniedCommand,
} from "../../plugins/pipeline-core/hooks/guard-lifecycle-ready.mjs";
import { MAX_AND_CHAIN_SEGMENTS } from "../../plugins/pipeline-core/lib/guard/grammar-denials.mjs";
import { ADMITTED_DISPATCH_FORMS } from "../../plugins/pipeline-core/lib/commit-message-policy.mjs";

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
export const OBLIGATIONS_PATH = join(REPO_ROOT, "templates", "prompts", "agent-obligations.md");

/**
 * The text said to each `Dispatch:` form of section 6, keyed by the `id` of `ADMITTED_DISPATCH_FORMS` (the list of forms is read
 * from the policy, never typed here; the prose around them is hand-maintained). A form with prose renders as a bullet with its
 * paragraph; every other exported form renders in the "further bindings" list, with its gloss when it has one. An id that is no
 * longer exported fails the generation instead of rendering a stale bullet. The rendered forms include
 * `Dispatch: stage-0 (elephant)` and `Dispatch: design (elephant)` (named here because the pin
 * `installed-design-trailer-example-is-rejected-by-git-guard.test.mjs` still reads this source for them).
 */
const DISPATCH_FORM_PROSE = Object.freeze({
  goldfish: {
    head: " — a dispatched fresh-context run. This is a",
    rest: [
      "    claim about a *specific* dispatch, so it has to survive being checked against",
      "    one: `evidence/dispatch-record-<TASK_ID>.json` must exist, its `outcome` must",
      "    be terminal rather than `in-progress`, and its `report.changedFiles` must",
      "    cover the paths the commit touches. Never borrow an ID whose own scope",
      "    excludes the work — that is the failure this pair exists to make visible.",
    ],
  },
  "stage-0": {
    head: " — the direct-Elephant trailer for a bounded",
    rest: [
      "    fast-path fix. Implementation self-execution still requires every",
      "    fast-path criterion in operating-model §3.3, at any rigor: at most 3 files,",
      "    at most 60 changed lines, at most 25 of them production logic, tests green.",
      "    The trailer does not establish those criteria or",
      "    waive path, phase, signature or protected-source gates.",
    ],
  },
  design: {
    head: " — the direct-Elephant trailer for",
    rest: [
      "    design-phase authoring under EL-16 and Alfred Spec §21.5. No dispatch",
      "    record is looked up; the commit may change at most 10 paths (more is",
      "    `UNVERIFIABLE`, as are unreadable paths). It grants no production",
      "    implementation authority and waives no path, phase, signature or",
      "    protected-source gate.",
      "    Use the current sanctioned source-binding and document-integration actions;",
      "    an unavailable authorship verdict is not permission to bypass a gate.",
    ],
  },
});
const DISPATCH_FORM_GLOSS = Object.freeze({
  "elephant-generated": " — a verified generator's script path",
  integration: " — the signed quality package",
  "elephant-exception": " — work the PO exempted from EL-01 by a recorded decision",
});
for (const id of [...Object.keys(DISPATCH_FORM_PROSE), ...Object.keys(DISPATCH_FORM_GLOSS)]) {
  if (!ADMITTED_DISPATCH_FORMS.some((form) => form.id === id)) {
    throw new Error(`generate-agent-obligations: the text for Dispatch form "${id}" has no entry in ADMITTED_DISPATCH_FORMS (plugins/pipeline-core/lib/commit-message-policy.mjs); remove or rename it in DISPATCH_FORM_PROSE/DISPATCH_FORM_GLOSS`);
  }
}

/**
 * The command shapes the document reports on. Nothing here asserts an outcome:
 * the outcome is asked of the guard below, so a grammar change rewrites the
 * document instead of contradicting it. Chosen to cover what actually cost this
 * repository time — the bounded read pipelines, the redirect forms, and the
 * multi-line commit message that lost a finished dispatch.
 */
const PROBE_COMMANDS = Object.freeze([
  "git status --short",
  "git rev-parse HEAD",
  "rg -n 'needle' file.txt",
  "rg -n 'needle' file.txt | head -20",
  "rg -n 'a' x | rg -n 'b'",
  "git commit -F msg.txt -- a.md",
  "git commit -m 'one line'",
  "git commit -m 'line one\n\nline two'",
  "git status && git log",
  "git status ; git log",
  "echo hi > out.txt",
  "cat a.txt 2>&1",
  "ls | tee out.txt",
]);

// C70-S2 (G6): the synopsis lines of section 10, each read from the script's own usage text and parser (never from memory) and
// pinned against that script by plugins/pipeline-core/lib/pins/agent-obligations-synopses-match-the-scripts.test.mjs.
// A line is `<script>.mjs <args>`; " | " separates the forms of one script.
const SCRIPT_SYNOPSES = Object.freeze([
  "pipeline-start-preflight.mjs [--role <elephant|goldfish|critic>]",
  "onboarding-init.mjs --root <project-dir> [--runner claude|codex|antigravity] [--step-cap <n>]",
  "prepare-dispatch.mjs goldfish --root <root> --package <package.json> [--out scratch/<briefing>.md] | critic-round prepare --root <root> (--auto | --spec <path> --base <ref> --candidate <full commit id>) --model-id <id> [--effort <effort>] [--delta --commit <sha>] [--label <name> -- <cmd>] | critic-round close --root <root> --folder <folder>",
  "dispatch-briefing.mjs build --package <package.json> [--out scratch/<briefing>.md] [--root <directory>]",
  "wait-host-commit.mjs --root <project-root> --dispatch <dispatch id> --after <ISO time of the launch> [--timeout-seconds <1..170>]",
  "slice-queue.mjs <verb> [<id>] --queue <path> [--root <dir>] [--session <id>] [--limit <n>] [--reason <why>] [--how <how>]; verbs: validate next wave add defer hold depend cancel pause reap finish report progress requalify approve-serial-depth",
  "land-wave.mjs plan|apply --root <repo> (--wave <manifest file> | --dispatch <id> [--dispatch <id>...], 1..50 ids in landing order) [--expect-sha256 <waveSha256 that plan printed>, required for apply]",
  "agy-native-integrate.mjs plan|apply --root <root> --branch <subagent-...> --allowed-path <p>... [--expect-sha256 <planSha256>, required for apply]",
  "dispatch-record-write.mjs --root <path> (--request | --attested-request | --critic-addendum) <repo-relative-json>",
  "routine-repair.mjs run heal --root <root> --reason <why> [--no-goldfish-running]",
  "finish-feature.mjs --one-shot --by <name> --architecture-impact <value> [--root <repo>] [--stage]",
  "push-prepare.mjs --by <name> --remote <remote> --destination refs/heads/<branch>",
  "pipeline-state.mjs inspect | set-phase --phase <design|implementation> [--verify-command <cmd>] | approve-push [--by <name>] --remote <remote> --destination <ref> --proof-request <path> --proof-authority <path> --proof <path>",
]);

function display(command) {
  return command.replace(/\n/gu, "\\n");
}

/** Ask the guard's own exported predicates, never its prose. */
function measureGrammar(root) {
  return PROBE_COMMANDS.map((command) => ({
    command,
    admitted: isReadOnlyDiagnosticCommand(command, root) === true,
    retryActions: (retryActionsForDeniedCommand(command, root) ?? []).length,
  }));
}

function protectedPaths(root) {
  const raw = JSON.parse(readFileSync(join(root, "project", "guard-config.json"), "utf8"));
  return Array.isArray(raw?.protectedTestPaths) ? raw.protectedTestPaths : [];
}

export function renderAgentObligations({ rootDir = REPO_ROOT } = {}) {
  const paths = protectedPaths(rootDir);
  const grammar = measureGrammar(rootDir);
  const admitted = grammar.filter((row) => row.admitted);
  const refused = grammar.filter((row) => !row.admitted);
  const withRetry = refused.filter((row) => row.retryActions > 0);

  const lines = [];
  const put = (line = "") => lines.push(line);

  put("<!--");
  put("GENERATED FILE — do not edit by hand.");
  put("Produced by: harness/scripts/generate-agent-obligations.mjs");
  put("Pinned by:   harness/scripts/generate-agent-obligations.test.mjs (byte equality)");
  put("");
  put("Every rule below is read from the component that enforces it. Editing this");
  put("file instead of its source makes the suite red, which is the point: a");
  put("hand-written second copy of a rule a guard owns is what drifts.");
  put("-->");
  put();
  put("# Obligations every dispatched agent is measured against");
  put();
  put("Include this file's contents in every Goldfish and Critic briefing, or point");
  put("the agent at this path. These rules are enforced at runtime by the guard");
  put("union. Until this file existed they were stated nowhere an agent reads, and");
  put("agents learned them by being refused — which costs a retry, and every retry");
  put("spends a tool use from the budget that is also the stop condition.");
  put();

  put("## 1. One simple command per Bash call (the closed shell grammar)");
  put();
  put("<!-- hand-maintained, except the `&&` segment bound below, which is read from the guard's");
  put("     exported MAX_AND_CHAIN_SEGMENTS (plugins/pipeline-core/lib/guard/");
  put("     grammar-denials.mjs); the prose of this rule is stated here. The same module exports the");
  put("     admitted shell shapes as data (ADMITTED_GRAMMAR_SHAPES, GRAMMAR_DENIAL_REMEDY) and the");
  put("     generated briefing carries them. Source of truth:");
  put("     plugins/pipeline-core/hooks/guard-lifecycle-ready.mjs. The two tables");
  put("     below ARE measured. -->");
  put();
  put("`guard-lifecycle-ready` admits **one simple command per tool call**.");
  put("No `;`, no redirects (`>`, `2>&1`, `| tee`), no line continuations. Chaining");
  put(`with \`&&\` is admitted only as up to ${MAX_AND_CHAIN_SEGMENTS} segments, and only when every segment is`);
  put("itself an admitted read-only shape (or the small always-safe-write allowlist:");
  put("`echo`, `mkdir -p` under `scratch/`, `cd` to the absolute project root). The only admitted piping is the bounded");
  put("read-only diagnostic pipelines (a read command into `head` or `tail`, or `rg`/`grep` into");
  put("`rg`/`grep`); every grammar refusal prints the complete current list with its");
  put("bounds, so read that list instead of guessing.");
  put("For example, bounded read-only `&&` chains (e.g. `git status --short && git log -1`)");
  put("are admitted, while mixed read+write `&&` chains are refused (run each command separately).");
  put();
  put("The two workarounds that cost the most time before they were written down:");
  put();
  put("- **A provenance-bearing commit.** Stage with `git add -- <paths>` as its own");
  put("  call. For your own (non-dispatched) commits, then commit in ONE plain command:");
  put('  `git commit -m <subject> [-m <body>] --trailer "AI-Assisted: true" --trailer "Dispatch: <ID>" -- <paths>`.');
  put("  One `-m` per paragraph; the two trailers only as `--trailer` flags, never as `-m`");
  put("  (each `-m` adds a blank line). Two Git facts decide whether it is admitted: a body whose");
  put("  last paragraph is plain prose keeps the blank line before the trailers; a last body");
  put("  paragraph made only of `Key: value` lines is read by Git as a trailer block, the");
  put("  trailers are glued under it with no blank line, and the commit is refused");
  put("  (`GIT-03-TRAILERS-GLUED-TO-BODY`). Keep the body prose, or use the file route.");
  put("  For a long or multi-paragraph body, non-ASCII text, a backslash or a newline inside an");
  put("  argument, write the message (subject, blank line, body, blank line, then the");
  put("  `AI-Assisted: true` and `Dispatch:` trailers) to a file under `scratch/commit-msg/` and");
  put("  commit with `git commit -F <msgfile> -- <paths>`. The guard-push limit is exact, not");
  put("  blanket: it admits a quoted parenthesised trailer value such as");
  put("  `Dispatch: <ID> (goldfish)` in the one-command form only for one plain printable-ASCII");
  put("  `git commit` on one line, with no backslash and no global option (`-c`, `-C`); outside");
  put("  that shape the parenthesis is refused. Git itself has no problem with it. A dispatched");
  put("  Goldfish uses the message-file route its briefing names (§6).");
  put("- **Capturing output to a file.** `>`, `2>&1` and `| tee` are all refused.");
  put("  Write the file from Node instead.");
  put();
  put("One more, not enforced by a guard and therefore easy to miss: `rg -r` is");
  put("*replace*, so `rg -rn 'x'` silently means `rg -r n 'x'` and prints nonsense.");
  put("Use `rg -n`.");
  put("**Admitted `rg` / `head` flags:** `rg` accepts `-n`, `-l`, `-i`, `-c`, `-F`, `-w`, `-A`/`-B`/`-C` `<N>`, and at most");
  put("ONE `-g '*.ext'` or `-g '!*.patch'` (NEVER `--glob`, NEVER repeated `-g`, NEVER `--max-count`/`-m`, NEVER `-P`/`--pcre2`,");
  put("NEVER path globs like `src/*/a.js`); `head -n <N>` ONLY (NEVER `head -c`). Narrow listings with `| rg <pattern>` or `| head -n <N>`.");
  put();
  put("On Windows the examples above are POSIX-shaped and three of them were refused there: `rg` and");
  put("`grep` are not on PATH, `ls -1` is a different command, and `& \"node\"` is outside the grammar");
  put("(`GUARD-PARSE-UNSUPPORTED`). Use the runner's native Read, Glob and Grep tools for reading and");
  put("searching, a plain `node <script> <args>` call for every Pipeline script (no `&` call operator, no");
  put("quoted executable), and explicit PowerShell (`powershell -NoProfile -Command ...`) only for what");
  put("those two cannot do.");
  put();
  put("### 1a. What a NON-READY session may still run");
  put();
  put("Measured at generation time via `isReadOnlyDiagnosticCommand()`. This is the");
  put("narrow read-only lane that survives when readiness is lost — the state you are");
  put("in precisely when you most need to look around. It is **not** the full set a");
  put("ready session may run, which is wider.");
  put();
  for (const row of admitted) put(`- \`${display(row.command)}\``);
  put();
  put("### 1b. Which refusals carry a typed retry action");
  put();
  put("Measured via `retryActionsForDeniedCommand()`. A refusal with actions names a");
  put("narrower command you may run instead; one with none does not, and hunting for");
  put("a route it never offered is wasted budget.");
  put();
  put("| Command | Typed retry actions |");
  put("|---|---|");
  for (const row of refused) put(`| \`${display(row.command)}\` | ${row.retryActions} |`);
  put();
  put("## 2. Protected test paths — and there is no in-session override");
  put();
  put(`Derived from \`project/guard-config.json\` (${paths.length} entries). \`guard-testpath\``);
  put("refuses every Edit/Write against these. For Pipeline plugin source in a source");
  put("checkout the override does not help either, and the reason is specific rather");
  put("than general: `recordHumanGuardDenial()` takes the `eligible.authorCandidate`");
  put("branch (`plugins/pipeline-core/lib/human-guard-override.mjs`) and returns");
  put("`status: \"author-repair-required\"` instead of `\"planned\"`. Author repair needs");
  put("an explicit author source root, which a guard will not select on a human's");
  put("behalf. **Needing one of these is a stop condition — report it, do not hunt for");
  put("a route.**");
  put();
  put("| Id | Pattern (verbatim) |");
  put("|---|---|");
  for (const entry of paths) put(`| \`${entry.id}\` | \`${entry.pattern}\` |`);
  put();
  put("This is not a blanket rule about `plugins/pipeline-core/**`: files under that");
  put("tree that match no pattern above are ordinarily editable.");
  put();

  put("## 3. Where a draft-phase write is allowed");
  put();
  put("`guard-devplan` blocks implementation writes before plan approval, and exempts");
  put("these prefixes (derived from its exported `DEFAULT_EXEMPT_PREFIXES`):");
  put();
  for (const prefix of DEFAULT_EXEMPT_PREFIXES) put(`- \`${prefix}\``);
  put();
  put("`scratch/` is the right place for a probe or a throwaway fixture. Note what it");
  put("is **not**: onboarding does not add it to a project's `.gitignore`, and in the");
  put("Pipeline's own repository it *is* ignored — so anything durable left there is");
  put("lost. Move it to a tracked path before you finish.");
  put();

  put("## 4. Read-only scripts exempt from the gate-strength shell lane");
  put();
  put("Derived from `guard-lifecycle-ready`'s exported table. A command naming one of");
  put("these is not treated as a write to a gate-strength path:");
  put();
  for (const entry of GATE_STRENGTH_SHELL_READ_ONLY_SCRIPTS) put(`- \`${entry.path}\``);
  put();

  put("## 5. Which refusals can be lifted, and by whom");
  put();
  put("Do not guess, and do not read a table — **ask**:");
  put();
  put("```");
  put("node <plugin-root>/scripts/repair-map.mjs");
  put("```");
  put();
  // OBLIGROUTE-2. This printed the repository-relative form until 2026-08-09, and the
  // lifecycle guard refuses it: its admission compares against the absolute path of the
  // INSTALLED plugin's own copy, resolved from that module's import.meta.url, and its
  // test pins that a same-named script under any other root stays refused. So the one
  // command this section exists to hand an agent was itself blocked in the non-ready
  // state that most needs it -- the guard was fixed and the signpost was not.
  put("`<plugin-root>` is the absolute path the bootstrap printed as `plugin root`;");
  put("substitute it yourself. The guard admits that exact path and nothing else — a");
  put("copy of the same script inside the project tree is a different program and stays");
  put("refused — which is why no repository-relative form of this command works.");
  put();
  put("It queries the real override planner at runtime and separates three answers");
  put("that all look like \"refused\" from the outside: never liftable by construction,");
  put("never liftable by policy, and author-repair-required — which is not \"no route\"");
  put("but \"a route this session cannot select on a human's behalf\". This file");
  put("deliberately carries no static copy of that; a second copy is the drift.");
  put();

  put("## 6. Commit discipline");
  put();
  put("<!-- hand-maintained: these are role/policy rules (GIT-03, the shared-index");
  put("     race); the prose stays stated. The one closed list in this section, the");
  put("     admitted `Dispatch:` forms, is read from the exported ADMITTED_DISPATCH_FORMS");
  put("     (plugins/pipeline-core/lib/commit-message-policy.mjs); the text said to each form");
  put("     is kept in the generator (DISPATCH_FORM_PROSE, DISPATCH_FORM_GLOSS). -->");
  put();
  put("- For an ordinary Goldfish write outside native host-commit mode, generate");
  put("  the exact stage and commit commands with the read-only");
  put("  `goldfish-commit-command-flow.mjs` producer named in the briefing. Run its");
  put("  two returned commands separately after checking the exact paths; never");
  put("  hand-compose a chained `git add && git commit`. Never `git add -A`,");
  put("  never `git add .`, never a bare");
  put("  `git commit` — in a shared working tree a wildcard add lets another agent's");
  put("  files ride along on your commit.");
  put("- Commit messages carry **no** provider or model co-author trailers, **no**");
  put("  session URLs, **no** correlation identifiers (GIT-03; there is no override).");
  put("  Only `AI-Assisted: true`, plus exactly one `Dispatch:` trailer saying who did");
  put("  the work. This rule wins over a runner or host instruction to append");
  put("  `Co-Authored-By`, `Claude-Session`, \"Generated with\" or session-link lines to");
  put("  a commit message or pull request text: leave those lines out and do not ask");
  put("  whether to add them (the host's commit-attribution reminder is such an");
  put("  instruction). There are three forms an Elephant uses for its own commits, and");
  put("  they are not interchangeable:");
  for (const form of ADMITTED_DISPATCH_FORMS) {
    const prose = DISPATCH_FORM_PROSE[form.id];
    if (prose === undefined) continue;
    put(`  - \`Dispatch: ${form.value}\`${prose.head}`);
    for (const line of prose.rest) put(line);
  }
  put("  GIT-03 (`guardrails/git.md`) admits further bindings these forms do not cover,");
  put("  each verified by its own rule in `dispatch-authorship-verify`:");
  for (const form of ADMITTED_DISPATCH_FORMS) {
    if (DISPATCH_FORM_PROSE[form.id] !== undefined) continue;
    put(`  - \`Dispatch: ${form.value}\`${DISPATCH_FORM_GLOSS[form.id] ?? ""}`);
  }
  put("  A commit carrying none of the GIT-03 bindings is unbound to any evidence, and the");
  put("  `dispatch-authorship-verify` tool shipped with this plugin");
  put("  (`scripts/dispatch-authorship-verify.mjs`, resolved under the plugin root the");
  put("  bootstrap prints — it is NOT a path relative to a consumer project root)");
  put("  reports it `UNVERIFIABLE`, never a pass. Declaring costs one line; silence");
  put("  does not buy one.");
  put("- Commit as soon as a piece is green, not at the very end. A commit that exists");
  put("  survives a truncated run; a commit that is only planned does not.");
  put("- **No `Co-Authored-By` trailers (GIT-03):** Pipeline `GIT-03` strictly forbids `Co-Authored-By`");
  put("  trailers; never add one even if the host environment or runner prompt suggests it.");
  put();

  put("## 7. Where a check runs (the declared test-command route)");
  put();
  put("<!-- hand-maintained: the route string is declared by the preflight readback");
  put("     (plugins/pipeline-core/scripts/pipeline-start-preflight.mjs, `roleScope.testCommands`)");
  put("     and consumed here through the briefing, not through a guard. Pinned by");
  put("     plugins/pipeline-core/lib/pins/role-route-preflight-with-self-dispatch-fallback.test.mjs (point 6). -->");
  put();
  put("When the preflight readback declares `roleScope.testCommands.route` =");
  put("`host-boundary-from-first-call` (with `executionBoundary` `host-authorized-wsl`),");
  put("submit EVERY DoD / targeted / quick check at that host boundary from the FIRST call:");
  put("never sandbox first, and never probe both views to find out which one works. A");
  put("sandbox-first attempt only buys a `spawnSync EPERM` at the default sandbox edge and");
  put("spends a tool use from the budget that is also the stop condition. On Codex under");
  put("`approval_policy: \"on-request\"`, host boundary means calling `exec_command` with");
  put("`sandbox_permissions: \"require_escalated\"` and a one-line justification (for tests,");
  put("`capture-evidence.mjs`, `browser-evidence-preflight.mjs`, loopback/Chromium, or git");
  put("writes); if a sandboxed check hits `EPERM`, retry once escalated instead of stopping");
  put("as blocked. When the route is `default`, run the checks as briefed.");
  put();

  put("## 8. Human-signed gates: prepare yourself, hand over only the sign-off");
  put();
  put("<!-- hand-maintained: this is a role rule (PO decision 2026-11-02, signing parity on");
  put("     every runner), not a value any guard exports. The per-kind commands live in");
  put("     plugins/pipeline-core/skills/pipeline-start/references/push-approval.md. -->");
  put();
  put("On Claude, Codex and Antigravity alike, the agent runs every preparation step of a");
  put("human-signed gate itself: the read-only plan, the prepare and digest commands, and the");
  put("readback after the signature. Only the signature step in the PO's own terminal (the");
  put("passphrase entry) is the PO's. Never hand the PO a list of preparation commands, never");
  put("ask the PO to run a command the agent is admitted to run, and never describe a");
  put("preparation step as \"PO only\". When a guard names an external operator for the");
  put("signature, hand over exactly that one line, then continue after the PO reports back.");
  put("Before handing any signing command to the PO, relay its plain-language purpose");
  put("(what is approved, what the signature binds, what happens after signing, and what");
  put("happens without signing, from `signaturePurpose` or the printed `Purpose:` block)");
  put("in the PO's language, never paraphrased into a different meaning.");
  put("Do not change the tracked or untracked tree between handing over a tree-bound");
  put("signature command and its return.");
  put();
  put("While a gate waits for a human, say once what is awaited. Do not re-check an unchanged");
  put("gate, and answer an automatic continuation in one line until the human has acted.");
  put();

  put("## 9. Small habits that each cost a retry");
  put();
  put("<!-- hand-maintained: drawn from the loops chapters of the 2026-11 greenfield runs on all");
  put("     three runners; these are working rules, not values a guard exports. -->");
  put();
  put("- Give a native file-read tool an absolute path. A relative path fails in child sessions.");
  put("- Separate a revision from a path with `--`: `git diff <rev> -- <path>`.");
  put("- Commit with the one-command form (`-m` paragraphs plus `--trailer` flags, §1) when the");
  put("  body is plain prose; for a long body or the Goldfish route use `git commit -F <file>`.");
  put("- Never commit the output of a close or another Pipeline writer by hand. Run the command");
  put("  that the tool printed; it owns that commit.");
  put("- On a run longer than a few minutes, say briefly what is running and what comes next,");
  put("  so that nobody has to ask whether the work is still alive.");
  put("- Answer a question about what a consent or approval covers from its stored text, never");
  put("  from memory.");
  put("- Hand a printed command over unchanged. Where you must wrap a long path yourself, break");
  put("  only at a token boundary, never inside a path.");
  put("- Read Pipeline state from the project root with `node <plugin-root>/scripts/pipeline-state.mjs inspect`");
  put("  (accepts optional `--root <this-project-root>` and `--full-output`; never read `.claude/pipeline-state.json` directly).");
  put("- For `git config --get-regexp`, ALWAYS use a character class `[.]` instead of a backslash `\\.` (e.g., `'^user[.]'` or `'^branch[.]'`, never `'^user\\.'` or `'^branch\\.'`)");
  put("  so the closed shell grammar admits the read without a guard refusal.");
  put();

  put("## 10. Script synopses");
  put();
  put("<!-- hand-maintained: one line per script, each taken from that script's own usage text and argument");
  put("     parser (a support file where the script keeps them). Pinned by plugins/pipeline-core/lib/pins/");
  put("     agent-obligations-synopses-match-the-scripts.test.mjs: a flag or verb the script does not accept fails. -->");
  put();
  put("The argv shape and the required flags of the scripts used most. `--help` of the script lists the rest.");
  put();
  for (const line of SCRIPT_SYNOPSES) put(`- \`node <plugin-root>/scripts/${line}\``);
  put();

  put("## 11. The runner's shell and tools, the consumer's paths, the edit and evidence routes");
  put();
  put("<!-- hand-maintained (C73 S6, AC-264): measured from the 2026-11-30 greenfield transcripts on all three");
  put("     runners; role/working rules, not values a guard exports. -->");
  put();
  put("- **Shell per runner.** Antigravity on Windows runs Windows PowerShell 5: no `&&` (use one command per call),");
  put("  `Get-ChildItem` instead of `ls -la`/`ls -R`, `Select-String` instead of `rg`/`grep`, `Get-Content` instead of");
  put("  `cat`; `rg` is absent unless probed. Claude and Codex on WSL or Linux run the closed POSIX grammar of §1.");
  put("  One command per call on every runner.");
  put("- **Your own briefing and this file** are read with the runner's native Read tool (an absolute path) or the");
  put("  admitted read form of §1; never open with `ls && git rev-parse` or `ls plugins`.");
  put("- **Consumer paths.** A Pipeline script is named by the absolute plugin root the dispatch printed:");
  put("  `node <plugin-root>/scripts/<script>.mjs`, never `plugins/pipeline-core/...` relative to a consumer project");
  put("  (the plugin is not in its tree: module not found). A consumer briefing does not cite a plugin-internal ADR or doc path.");
  put("- **Edit and read routes.** Change files with the Edit or Write tool (on Codex code-mode, `functions.exec` with");
  put("  `tools.apply_patch` using repository-relative paths IS the native edit/write tool, and `tools.exec_command` is");
  put("  the admitted read/test tool), never a heredoc append or a shell redirect. Inside a dispatched Goldfish,");
  put("  copying generated static/binary assets from `scratch/` into an allowed path uses `cp scratch/<src> <dst>`,");
  put("  not a scratch Node write script.");
  put("  Read with the admitted forms: no `grep --include`, no `tail -c`, no `node -e` (write a script under `scratch/`).");
  put("- **Evidence route.** `capture-evidence.mjs --out <file>` takes the repo-relative evidence path the briefing names,");
  put("  never a temporary directory outside the repository; one `--out` per capture, never reuse a path for a second capture.");
  put();
  return `${lines.join("\n")}\n`;
}

if (isDirectInvocation(import.meta.url)) {
  const argv = process.argv.slice(2);
  const rootDir = argv.includes("--root") ? argv[argv.indexOf("--root") + 1] : REPO_ROOT;
  const rendered = renderAgentObligations({ rootDir });
  if (argv.includes("--stdout")) process.stdout.write(rendered);
  else {
    writeFileSync(OBLIGATIONS_PATH, rendered, "utf8");
    process.stdout.write(`wrote templates/prompts/agent-obligations.md (${Buffer.byteLength(rendered, "utf8")} bytes)\n`);
  }
}
