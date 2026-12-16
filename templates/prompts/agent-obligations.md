<!--
GENERATED FILE — do not edit by hand.
Produced by: harness/scripts/generate-agent-obligations.mjs
Pinned by:   harness/scripts/generate-agent-obligations.test.mjs (byte equality)

Every rule below is read from the component that enforces it. Editing this
file instead of its source makes the suite red, which is the point: a
hand-written second copy of a rule a guard owns is what drifts.
-->

# Obligations every dispatched agent is measured against

Include this file's contents in every Goldfish and Critic briefing, or point
the agent at this path. These rules are enforced at runtime by the guard
union. Until this file existed they were stated nowhere an agent reads, and
agents learned them by being refused — which costs a retry, and every retry
spends a tool use from the budget that is also the stop condition.

## 1. One simple command per Bash call (the closed shell grammar)

<!-- hand-maintained, except the `&&` segment bound below, which is read from the guard's
     exported MAX_AND_CHAIN_SEGMENTS (plugins/pipeline-core/lib/guard/
     grammar-denials.mjs); the prose of this rule is stated here. The same module exports the
     admitted shell shapes as data (ADMITTED_GRAMMAR_SHAPES, GRAMMAR_DENIAL_REMEDY) and the
     generated briefing carries them. Source of truth:
     plugins/pipeline-core/hooks/guard-lifecycle-ready.mjs. The two tables
     below ARE measured. -->

`guard-lifecycle-ready` admits **one simple command per tool call**.
No `;`, no redirects (`>`, `2>&1`, `| tee`), no line continuations. Chaining
with `&&` is admitted only as up to 6 segments, and only when every segment is
itself an admitted read-only shape (or the small always-safe-write allowlist:
`echo`, `mkdir -p` under `scratch/`, `cd` to the absolute project root). The only admitted piping is the bounded
read-only diagnostic pipelines (a read command into `head` or `tail`, or `rg`/`grep` into
`rg`/`grep`); every grammar refusal prints the complete current list with its
bounds, so read that list instead of guessing.
For example, bounded read-only `&&` chains (e.g. `git status --short && git log -1`)
are admitted, while mixed read+write `&&` chains are refused (run each command separately).

The two workarounds that cost the most time before they were written down:

- **A provenance-bearing commit.** Stage with `git add -- <paths>` as its own
  call. For your own (non-dispatched) commits, then commit in ONE plain command:
  `git commit -m <subject> [-m <body>] --trailer "AI-Assisted: true" --trailer "Dispatch: <ID>" -- <paths>`.
  One `-m` per paragraph; the two trailers only as `--trailer` flags, never as `-m`
  (each `-m` adds a blank line). Two Git facts decide whether it is admitted: a body whose
  last paragraph is plain prose keeps the blank line before the trailers; a last body
  paragraph made only of `Key: value` lines is read by Git as a trailer block, the
  trailers are glued under it with no blank line, and the commit is refused
  (`GIT-03-TRAILERS-GLUED-TO-BODY`). Keep the body prose, or use the file route.
  For a long or multi-paragraph body, non-ASCII text, a backslash or a newline inside an
  argument, write the message (subject, blank line, body, blank line, then the
  `AI-Assisted: true` and `Dispatch:` trailers) to a file under `scratch/commit-msg/` and
  commit with `git commit -F <msgfile> -- <paths>`. The guard-push limit is exact, not
  blanket: it admits a quoted parenthesised trailer value such as
  `Dispatch: <ID> (goldfish)` in the one-command form only for one plain printable-ASCII
  `git commit` on one line, with no backslash and no global option (`-c`, `-C`); outside
  that shape the parenthesis is refused. Git itself has no problem with it. A dispatched
  Goldfish uses the message-file route its briefing names (§6).
- **Capturing output to a file.** `>`, `2>&1` and `| tee` are all refused.
  Write the file from Node instead.

One more, not enforced by a guard and therefore easy to miss: `rg -r` is
*replace*, so `rg -rn 'x'` silently means `rg -r n 'x'` and prints nonsense.
Use `rg -n`.
**Admitted `rg` / `head` flags:** `rg` accepts `-n`, `-l`, `-i`, `-c`, `-F`, `-w`, `-A`/`-B`/`-C` `<N>`, and at most
ONE `-g '*.ext'` or `-g '!*.patch'` (NEVER `--glob`, NEVER repeated `-g`, NEVER `--max-count`/`-m`, NEVER `-P`/`--pcre2`,
NEVER path globs like `src/*/a.js`); `head -n <N>` ONLY (NEVER `head -c`). Narrow listings with `| rg <pattern>` or `| head -n <N>`.

On Windows the examples above are POSIX-shaped and three of them were refused there: `rg` and
`grep` are not on PATH, `ls -1` is a different command, and `& "node"` is outside the grammar
(`GUARD-PARSE-UNSUPPORTED`). Use the runner's native Read, Glob and Grep tools for reading and
searching, a plain `node <script> <args>` call for every Pipeline script (no `&` call operator, no
quoted executable), and explicit PowerShell (`powershell -NoProfile -Command ...`) only for what
those two cannot do.

### 1a. What a NON-READY session may still run

Measured at generation time via `isReadOnlyDiagnosticCommand()`. This is the
narrow read-only lane that survives when readiness is lost — the state you are
in precisely when you most need to look around. It is **not** the full set a
ready session may run, which is wider.

- `git status --short`
- `git rev-parse HEAD`
- `git status && git log`

### 1b. Which refusals carry a typed retry action

Measured via `retryActionsForDeniedCommand()`. A refusal with actions names a
narrower command you may run instead; one with none does not, and hunting for
a route it never offered is wasted budget.

| Command | Typed retry actions |
|---|---|
| `rg -n 'needle' file.txt` | 0 |
| `rg -n 'needle' file.txt | head -20` | 0 |
| `rg -n 'a' x | rg -n 'b'` | 0 |
| `git commit -F msg.txt -- a.md` | 0 |
| `git commit -m 'one line'` | 0 |
| `git commit -m 'line one\n\nline two'` | 0 |
| `git status ; git log` | 2 |
| `echo hi > out.txt` | 0 |
| `cat a.txt 2>&1` | 0 |
| `ls | tee out.txt` | 0 |

## 2. Protected test paths — and there is no in-session override

Derived from `project/guard-config.json` (13 entries). `guard-testpath`
refuses every Edit/Write against these. For Pipeline plugin source in a source
checkout the override does not help either, and the reason is specific rather
than general: `recordHumanGuardDenial()` takes the `eligible.authorCandidate`
branch (`plugins/pipeline-core/lib/human-guard-override.mjs`) and returns
`status: "author-repair-required"` instead of `"planned"`. Author repair needs
an explicit author source root, which a guard will not select on a human's
behalf. **Needing one of these is a stop condition — report it, do not hunt for
a route.**

| Id | Pattern (verbatim) |
|---|---|
| `TP-1` | `plugins/pipeline-core/hooks/guard-git\.test\.mjs$` |
| `TP-2` | `plugins/pipeline-core/hooks/guard-testpath\.test\.mjs$` |
| `TP-3` | `harness/scripts/verify\.mjs$` |
| `TP-4` | `plugins/pipeline-core/hooks/hooks\.json$` |
| `TP-5` | `(?:plugins/pipeline-core/hooks/guard-push(?:-v2)?|harness/scripts/pipeline-state)\.test\.mjs$` |
| `TP-6` | `plugins/pipeline-core/hooks/guard-gate-strength\.test\.mjs$` |
| `TP-7` | `plugins/pipeline-core/hooks/guard-testpath-override\.test\.mjs$` |
| `TP-8` | `plugins/pipeline-core/lib/entrypoint\.test\.mjs$` |
| `TP-9` | `plugins/pipeline-core/lib/critical-human-proof-policy\.test\.mjs$` |
| `TP-10` | `plugins/pipeline-core/hooks/notebook-write-coverage\.test\.mjs$` |
| `TP-11` | `plugins/pipeline-core/lib/public-core-origin-allowlist\.test\.mjs$` |
| `TP-12` | `plugins/pipeline-core/lib/self-application-attestation-gate\.test\.mjs$` |
| `TP-13` | `harness/verify-suites\.json$` |

This is not a blanket rule about `plugins/pipeline-core/**`: files under that
tree that match no pattern above are ordinarily editable.

## 3. Where a draft-phase write is allowed

`guard-devplan` blocks implementation writes before plan approval, and exempts
these prefixes (derived from its exported `DEFAULT_EXEMPT_PREFIXES`):

- `docs/`
- `specs/`
- `backlog/`
- `scratch/`

`scratch/` is the right place for a probe or a throwaway fixture. Note what it
is **not**: onboarding does not add it to a project's `.gitignore`, and in the
Pipeline's own repository it *is* ignored — so anything durable left there is
lost. Move it to a tracked path before you finish.

## 4. Read-only scripts exempt from the gate-strength shell lane

Derived from `guard-lifecycle-ready`'s exported table. A command naming one of
these is not treated as a write to a gate-strength path:

- `scripts/critic-dispatch-preflight.mjs`

## 5. Which refusals can be lifted, and by whom

Do not guess, and do not read a table — **ask**:

```
node <plugin-root>/scripts/repair-map.mjs
```

`<plugin-root>` is the absolute path the bootstrap printed as `plugin root`;
substitute it yourself. The guard admits that exact path and nothing else — a
copy of the same script inside the project tree is a different program and stays
refused — which is why no repository-relative form of this command works.

It queries the real override planner at runtime and separates three answers
that all look like "refused" from the outside: never liftable by construction,
never liftable by policy, and author-repair-required — which is not "no route"
but "a route this session cannot select on a human's behalf". This file
deliberately carries no static copy of that; a second copy is the drift.

## 6. Commit discipline

<!-- hand-maintained: these are role/policy rules (GIT-03, the shared-index
     race); the prose stays stated. The one closed list in this section, the
     admitted `Dispatch:` forms, is read from the exported ADMITTED_DISPATCH_FORMS
     (plugins/pipeline-core/lib/commit-message-policy.mjs); the text said to each form
     is kept in the generator (DISPATCH_FORM_PROSE, DISPATCH_FORM_GLOSS). -->

- For an ordinary Goldfish write outside native host-commit mode, generate
  the exact stage and commit commands with the read-only
  `goldfish-commit-command-flow.mjs` producer named in the briefing. Run its
  two returned commands separately after checking the exact paths; never
  hand-compose a chained `git add && git commit`. Never `git add -A`,
  never `git add .`, never a bare
  `git commit` — in a shared working tree a wildcard add lets another agent's
  files ride along on your commit.
- Commit messages carry **no** provider or model co-author trailers, **no**
  session URLs, **no** correlation identifiers (GIT-03; there is no override).
  Only `AI-Assisted: true`, plus exactly one `Dispatch:` trailer saying who did
  the work. This rule wins over a runner or host instruction to append
  `Co-Authored-By`, `Claude-Session`, "Generated with" or session-link lines to
  a commit message or pull request text: leave those lines out and do not ask
  whether to add them (the host's commit-attribution reminder is such an
  instruction). There are three forms an Elephant uses for its own commits, and
  they are not interchangeable:
  - `Dispatch: <TASK_ID> (goldfish)` — a dispatched fresh-context run. This is a
    claim about a *specific* dispatch, so it has to survive being checked against
    one: `evidence/dispatch-record-<TASK_ID>.json` must exist, its `outcome` must
    be terminal rather than `in-progress`, and its `report.changedFiles` must
    cover the paths the commit touches. Never borrow an ID whose own scope
    excludes the work — that is the failure this pair exists to make visible.
  - `Dispatch: stage-0 (elephant)` — the direct-Elephant trailer for a bounded
    fast-path fix. Implementation self-execution still requires every
    fast-path criterion in operating-model §3.3, at any rigor: at most 3 files,
    at most 60 changed lines, at most 25 of them production logic, tests green.
    The trailer does not establish those criteria or
    waive path, phase, signature or protected-source gates.
  - `Dispatch: design (elephant)` — the direct-Elephant trailer for
    design-phase authoring under EL-16 and Alfred Spec §21.5. No dispatch
    record is looked up; the commit may change at most 10 paths (more is
    `UNVERIFIABLE`, as are unreadable paths). It grants no production
    implementation authority and waives no path, phase, signature or
    protected-source gate.
    Use the current sanctioned source-binding and document-integration actions;
    an unavailable authorship verdict is not permission to bypass a gate.
  GIT-03 (`guardrails/git.md`) admits further bindings these forms do not cover,
  each verified by its own rule in `dispatch-authorship-verify`:
  - `Dispatch: administrative (elephant)`
  - `Dispatch: <TASK_ID> (critic)`
  - `Dispatch: <path> (elephant-generated)` — a verified generator's script path
  - `Dispatch: quality-package-<digest> (integration)` — the signed quality package
  - `Dispatch: D<n> (elephant-exception)` — work the PO exempted from EL-01 by a recorded decision
  A commit carrying none of the GIT-03 bindings is unbound to any evidence, and the
  `dispatch-authorship-verify` tool shipped with this plugin
  (`scripts/dispatch-authorship-verify.mjs`, resolved under the plugin root the
  bootstrap prints — it is NOT a path relative to a consumer project root)
  reports it `UNVERIFIABLE`, never a pass. Declaring costs one line; silence
  does not buy one.
- Commit as soon as a piece is green, not at the very end. A commit that exists
  survives a truncated run; a commit that is only planned does not.
- **No `Co-Authored-By` trailers (GIT-03):** Pipeline `GIT-03` strictly forbids `Co-Authored-By`
  trailers; never add one even if the host environment or runner prompt suggests it.

## 7. Where a check runs (the declared test-command route)

<!-- hand-maintained: the route string is declared by the preflight readback
     (plugins/pipeline-core/scripts/pipeline-start-preflight.mjs, `roleScope.testCommands`)
     and consumed here through the briefing, not through a guard. Pinned by
     plugins/pipeline-core/lib/pins/role-route-preflight-with-self-dispatch-fallback.test.mjs (point 6). -->

When the preflight readback declares `roleScope.testCommands.route` =
`host-boundary-from-first-call` (with `executionBoundary` `host-authorized-wsl`),
submit EVERY DoD / targeted / quick check at that host boundary from the FIRST call:
never sandbox first, and never probe both views to find out which one works. A
sandbox-first attempt only buys a `spawnSync EPERM` at the default sandbox edge and
spends a tool use from the budget that is also the stop condition. On Codex under
`approval_policy: "on-request"`, host boundary means calling `exec_command` with
`sandbox_permissions: "require_escalated"` and a one-line justification (for tests,
`capture-evidence.mjs`, `browser-evidence-preflight.mjs`, loopback/Chromium, or git
writes); if a sandboxed check hits `EPERM`, retry once escalated instead of stopping
as blocked. When the route is `default`, run the checks as briefed.

## 8. Human-signed gates: prepare yourself, hand over only the sign-off

<!-- hand-maintained: this is a role rule (PO decision 2026-11-02, signing parity on
     every runner), not a value any guard exports. The per-kind commands live in
     plugins/pipeline-core/skills/pipeline-start/references/push-approval.md. -->

On Claude, Codex and Antigravity alike, the agent runs every preparation step of a
human-signed gate itself: the read-only plan, the prepare and digest commands, and the
readback after the signature. Only the signature step in the PO's own terminal (the
passphrase entry) is the PO's. Never hand the PO a list of preparation commands, never
ask the PO to run a command the agent is admitted to run, and never describe a
preparation step as "PO only". When a guard names an external operator for the
signature, hand over exactly that one line, then continue after the PO reports back.
Before handing any signing command to the PO, relay its plain-language purpose
(what is approved, what the signature binds, what happens after signing, and what
happens without signing, from `signaturePurpose` or the printed `Purpose:` block)
in the PO's language, never paraphrased into a different meaning.
Do not change the tracked or untracked tree between handing over a tree-bound
signature command and its return.

While a gate waits for a human, say once what is awaited. Do not re-check an unchanged
gate, and answer an automatic continuation in one line until the human has acted.

## 9. Small habits that each cost a retry

<!-- hand-maintained: drawn from the loops chapters of the 2026-11 greenfield runs on all
     three runners; these are working rules, not values a guard exports. -->

- Give a native file-read tool an absolute path. A relative path fails in child sessions.
- Separate a revision from a path with `--`: `git diff <rev> -- <path>`.
- Commit with the one-command form (`-m` paragraphs plus `--trailer` flags, §1) when the
  body is plain prose; for a long body or the Goldfish route use `git commit -F <file>`.
- Never commit the output of a close or another Pipeline writer by hand. Run the command
  that the tool printed; it owns that commit.
- On a run longer than a few minutes, say briefly what is running and what comes next,
  so that nobody has to ask whether the work is still alive.
- Answer a question about what a consent or approval covers from its stored text, never
  from memory.
- Hand a printed command over unchanged. Where you must wrap a long path yourself, break
  only at a token boundary, never inside a path.
- Read Pipeline state from the project root with `node <plugin-root>/scripts/pipeline-state.mjs inspect`
  (accepts optional `--root <this-project-root>` and `--full-output`; never read `.claude/pipeline-state.json` directly).
- For `git config --get-regexp`, ALWAYS use a character class `[.]` instead of a backslash `\.` (e.g., `'^user[.]'` or `'^branch[.]'`, never `'^user\.'` or `'^branch\.'`)
  so the closed shell grammar admits the read without a guard refusal.

## 10. Script synopses

<!-- hand-maintained: one line per script, each taken from that script's own usage text and argument
     parser (a support file where the script keeps them). Pinned by plugins/pipeline-core/lib/pins/
     agent-obligations-synopses-match-the-scripts.test.mjs: a flag or verb the script does not accept fails. -->

The argv shape and the required flags of the scripts used most. `--help` of the script lists the rest.

- `node <plugin-root>/scripts/pipeline-start-preflight.mjs [--role <elephant|goldfish|critic>]`
- `node <plugin-root>/scripts/onboarding-init.mjs --root <project-dir> [--runner claude|codex|antigravity] [--step-cap <n>]`
- `node <plugin-root>/scripts/prepare-dispatch.mjs goldfish --root <root> --package <package.json> [--out scratch/<briefing>.md] | critic-round prepare --root <root> (--auto | --spec <path> --base <ref> --candidate <full commit id>) --model-id <id> [--effort <effort>] [--delta --commit <sha>] [--label <name> -- <cmd>] | critic-round close --root <root> --folder <folder>`
- `node <plugin-root>/scripts/dispatch-briefing.mjs build --package <package.json> [--out scratch/<briefing>.md] [--root <directory>]`
- `node <plugin-root>/scripts/wait-host-commit.mjs --root <project-root> --dispatch <dispatch id> --after <ISO time of the launch> [--timeout-seconds <1..170>]`
- `node <plugin-root>/scripts/slice-queue.mjs <verb> [<id>] --queue <path> [--root <dir>] [--session <id>] [--limit <n>] [--reason <why>] [--how <how>]; verbs: validate next wave add defer hold depend cancel pause reap finish report progress requalify approve-serial-depth`
- `node <plugin-root>/scripts/land-wave.mjs plan|apply --root <repo> (--wave <manifest file> | --dispatch <id> [--dispatch <id>...], 1..50 ids in landing order) [--expect-sha256 <waveSha256 that plan printed>, required for apply]`
- `node <plugin-root>/scripts/agy-native-integrate.mjs plan|apply --root <root> --branch <subagent-...> --allowed-path <p>... [--expect-sha256 <planSha256>, required for apply]`
- `node <plugin-root>/scripts/dispatch-record-write.mjs --root <path> (--request | --attested-request | --critic-addendum) <repo-relative-json>`
- `node <plugin-root>/scripts/routine-repair.mjs run heal --root <root> --reason <why> [--no-goldfish-running]`
- `node <plugin-root>/scripts/finish-feature.mjs --one-shot --by <name> --architecture-impact <value> [--root <repo>] [--stage]`
- `node <plugin-root>/scripts/push-prepare.mjs --by <name> --remote <remote> --destination refs/heads/<branch>`
- `node <plugin-root>/scripts/pipeline-state.mjs inspect | set-phase --phase <design|implementation> [--verify-command <cmd>] | approve-push [--by <name>] --remote <remote> --destination <ref> --proof-request <path> --proof-authority <path> --proof <path>`

## 11. The runner's shell and tools, the consumer's paths, the edit and evidence routes

<!-- hand-maintained (C73 S6, AC-264): measured from the 2026-11-30 greenfield transcripts on all three
     runners; role/working rules, not values a guard exports. -->

- **Shell per runner.** Antigravity on Windows runs Windows PowerShell 5: no `&&` (use one command per call),
  `Get-ChildItem` instead of `ls -la`/`ls -R`, `Select-String` instead of `rg`/`grep`, `Get-Content` instead of
  `cat`; `rg` is absent unless probed. Claude and Codex on WSL or Linux run the closed POSIX grammar of §1.
  One command per call on every runner.
- **Your own briefing and this file** are read with the runner's native Read tool (an absolute path) or the
  admitted read form of §1; never open with `ls && git rev-parse` or `ls plugins`.
- **Consumer paths.** A Pipeline script is named by the absolute plugin root the dispatch printed:
  `node <plugin-root>/scripts/<script>.mjs`, never `plugins/pipeline-core/...` relative to a consumer project
  (the plugin is not in its tree: module not found). A consumer briefing does not cite a plugin-internal ADR or doc path.
- **Edit and read routes.** Change files with the Edit or Write tool (on Codex code-mode, `functions.exec` with
  `tools.apply_patch` using repository-relative paths IS the native edit/write tool, and `tools.exec_command` is
  the admitted read/test tool), never a heredoc append or a shell redirect. Inside a dispatched Goldfish,
  copying generated static/binary assets from `scratch/` into an allowed path uses `cp scratch/<src> <dst>`,
  not a scratch Node write script.
  Read with the admitted forms: no `grep --include`, no `tail -c`, no `node -e` (write a script under `scratch/`).
- **Evidence route.** `capture-evidence.mjs --out <file>` takes the repo-relative evidence path the briefing names,
  never a temporary directory outside the repository; one `--out` per capture, never reuse a path for a second capture.

