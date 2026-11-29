# Design: one dispatcher process per PreToolUse matcher and a bounded verdict receipt (ADR-0127 Decisions 2 and 3)

> Agent-Pipeline · Sprint Alfred · C71-T · design only (no production code, no test edit) · 2026-11-29
> Inputs: `docs/adr/0127-hook-cost-on-windows-one-process-per-tool-call-and-a-bounded-verdict-receipt.md`, `specs/sprint-alfred-epic/plans/c71/claude-windows-time-measurement-2026-11-29.md`. Decision 1 (phase cuts) is built (C71-I, C71-I2). Closest existing accepted criterion: AC-264; PRD and Spec unchanged.

All file:line references are to the clone state this design was written against (chain through C71-S). A line number is a locator, not a contract; each slice re-reads its files.

## 0. Findings that shape the design, and PO decisions needed

| # | Finding | Evidence | Consequence |
|---|---|---|---|
| F1 | Only 5 of the 14 PreToolUse guards expose an in-process evaluator today. The other 9 are top-level scripts: stdin read, rule body and `process.exit` interleaved at module level. | evaluators: `guard-lifecycle-ready.mjs:49` (`main`), `guard-dispatch-budget.mjs:557`, `guard-handover-size.mjs:140`, `guard-slicing.mjs:623`, `guard-advisor-prohibition.mjs:51`. Scripts: `guard-testpath.mjs:151`, `guard-devplan.mjs:381`, `guard-el01-tripwire.mjs:302`, `guard-onboarding-consent-lock.mjs:81`, `guard-gate-strength.mjs:326`, `guard-git.mjs:34`, `guard-push.mjs:80`, `guard-worktree-isolation.mjs:25`, `guard-dispatch.mjs:458` | The dispatcher cannot be built by wiring alone: nine guards need a mechanical extraction first (section 2, slices S2/S4/S5). |
| F2 | Today's matchers overlap and differ per tool. PowerShell is not in the budget or worktree matchers, Agent is not in the budget matcher, SendMessage is only in the budget matcher. | `hooks.json` PreToolUse entries 0, 3, 4, 5-12 | The table is per TOOL, not per matcher; a matcher is only a routing set (section 1). |
| F3 | The ADR says "the first refusal ends the chain"; the `hooks.json` header says every command in a matcher runs and any exit 2 blocks. Several guards write on their refusal path. | budget counter (`guard-dispatch-budget.mjs:557`, counts every call), gate-strength denied/consumed ledger events (`guard-gate-strength.mjs:249`, `:306`), override-request seeding by the write guards (root `CLAUDE.md`, hard rule on `guard-testpath.mjs`), git audit/override ledgers (`guard-git.mjs:75-81`) | Short-circuiting would drop those writes for every guard after the first refuser. See PO decision D1. |
| F4 | Governance stand-down is not uniform. 11 guards `exit(0)` early when the repository is not enrolled; `guard-git` still blocks the dangerous union then (`guard-git.mjs:62-71`); `guard-gate-strength` classifies the live plugin root and private state before any marker check (`:326-374`); lifecycle has the `--consume-owned-verification-guard` exception (`guard-lifecycle-ready.mjs:33`). | the same lines | One shared early exit in the dispatcher would change rules. Stand-down stays inside each guard (flag in the table). |
| F5 | Timeouts differ per guard (330, 120, 30, 20, 10, none) and cannot be enforced on synchronous in-process code. | `hooks.json` | Section 3.4. What the host does on a hook timeout is unmeasured. |
| F6 | The existing process-local DACL memo deliberately excludes timestamps from its key because a directory's mtime/ctime moves when an entry is written. | `windows-private-state.mjs:304-308` | A ctime-bound receipt misses on churning directories (section 5.6). |
| F7 | Measured pin count: 56 test files mention `hooks.json`; 8 of them parse the Claude PreToolUse array; 2 more enumerate hook names from it; the rest name the file as a path or read other events or other runners' manifests. | scan of the clone (`*.test.mjs` under `plugins/`, `harness/`, `scripts/`) | Section 4. |

PO decisions needed (each with a recommendation; none blocks the other slices except where stated):

| ID | Question | Options | Recommendation |
|---|---|---|---|
| D1 | Chain semantics of the dispatcher (ADR-0127 Decision 2 says the first refusal ends the chain). | (A) run every guard of the tool's list, aggregate: exit 2 if any guard exited 2, stderr of every refusing guard. Identical to the host's union today (all hooks run, any exit 2 blocks). (B) stop at the first refusal; keep only the observers (`mustRun`: budget, worktree isolation) running. Saves time on refusals only, drops later guards' refusal-path writes and their messages. | **A.** B changes observable behaviour (F3); the time it saves exists only on refused calls. If B is wanted, an ADR-0127 addendum must say so before S1. |
| D2 | How the receipt file is trusted without a native probe (section 5.5). | (A) unkeyed JSON, trusted by its location in the private tree and by identity binding. (B) additionally authenticated with a per-user MAC key kept outside the repository. | **B** for the DACL fact (a security decision), A acceptable for the two content facts. An ADR-0127 addendum and register entry come BEFORE the receipt code (PO direction 2026-11-29). Blocks S6 only. |
| D3 | A refusing call also produced exit-1 warnings from other guards. Today the user sees the warnings and the agent sees the refusal; one process has one stderr. | (A) on a refusal emit only the refusing guards' stderr; warnings go to the authority trace. (B) emit both, warnings after the refusals. | **A**: the agent-facing channel stays exactly today's refusal text. |

## 1. Wiring

### 1.1 Today, per tool (derived from the entry order of `hooks.json`; ordered, with timeouts in seconds)

| Tool | Guards in today's order | Processes |
|---|---|---|
| Edit, Write, NotebookEdit | budget(10) · worktree(10) · lifecycle(-) · gate-strength(-) · testpath(20) · devplan(20) · consent-lock(20) · el01(20) · handover-size(10) | 9 |
| Bash | budget · worktree · lifecycle · git(10) · push(30) | 5 |
| PowerShell | lifecycle · git · push (no budget, no worktree: existing gap, kept) | 3 |
| Read, Grep, Glob | budget · worktree · lifecycle | 3 |
| Task | dispatch(330) · budget · worktree · slicing(10) | 4 |
| Agent, Workflow | dispatch · worktree · slicing (Agent has no budget; kept) | 3 |
| TodoWrite | budget · worktree · slicing | 3 |
| WebFetch, WebSearch | budget · worktree | 2 |
| SendMessage | budget | 1 |
| advisor | advisor-prohibition(10) | 1 |
| SubagentHandback | native-goldfish-host(120) | 1 |

(Bash counts 6 in the measurement because the PostToolUse `claude-task-output-scope-posttool` is the sixth; PostToolUse, Stop, SessionStart, SubagentStart/Stop stay as they are.)

### 1.2 New shape of `hooks/hooks.json`, Claude runner (PreToolUse 13 entries to 7)

| Entry | `matcher` (exact string) | Command | Replaces |
|---|---|---|---|
| D1 write family | `Edit\|Write\|NotebookEdit` | `node "${CLAUDE_PLUGIN_ROOT}/hooks/pretool-dispatch.mjs" --runner claude` | entries 3, 4, 6, 7, 9, 10, 11 (for these tools) |
| D2 shell family | `Bash\|PowerShell` | same command | entries 3, 4 (Bash), 5, 8 |
| D3 read family | `Read\|Grep\|Glob` | same command | entries 3, 4, 5 (for these tools) |
| D4 dispatch family | `Task\|Agent\|Workflow\|TodoWrite` (string unchanged: pin NB02 names it) | same command | entries 0, 3, 4, 12 |
| D5 light family | `WebFetch\|WebSearch\|SendMessage` | same command | entries 3, 4 |
| advisor | `advisor` | unchanged (`guard-advisor-prohibition.mjs`, timeout 10) | pinned by `hooks-manifest-shape.test.mjs` as exactly one registration with a deepEqual command |
| SubagentHandback | `SubagentHandback` | unchanged (`native-goldfish-host.mjs`) | its stop timeout is read from `hooks.json` by `native-goldfish-host-state-part-1.mjs:409-418` |

- Every family entry carries `timeout` = sum of its slowest tool's member timeouts, counting members without a declared timeout at the host default. The host default must be read from the host during S1; it is not asserted here (unmeasured).
- A single-guard entry never gets a dispatcher: it gains nothing and keeps its existing pins green.
- The `$comment` fields of the removed entries move into the table file (section 1.3) so the why-text survives next to the data it explains.

### 1.3 One source of truth: `hooks/pretool-guard-table.mjs` (new, data plus one pure function)

```text
export const GUARDS = { <id>: { module, evaluate, timeoutSec, standDown, mustRun, writesOnRefusal } }
export const TOOLS  = { <tool_name>: [<guard id>, ...] }   // order = today's order, section 1.1
export function guardsForTool(tool) -> [guard id]
```

| Field | Meaning |
|---|---|
| `standDown` | `"exit0-unenrolled"` (11 guards, F4) or `"own"` (git, gate-strength, lifecycle with its argv exception). The dispatcher observes the governance scope ONCE per call and skips `exit0-unenrolled` guards when `requiresEnforcement` is false; `own` guards always run and decide themselves. |
| `mustRun` | budget and worktree isolation: observers; never skipped, whatever an earlier guard decided. |
| `writesOnRefusal` | documentation for D1 and the parity test (which state files to compare). |

Consumers of the table (so it is read, never copied): the dispatcher; the restated pins (section 4); `harness/scripts/generate-enforcement-doc.mjs` (one row per tool and guard, keeps `docs/enforcement.md` rows such as the `guard-slicing.mjs` row asserted by `check-doc-contracts.test.mjs:563`); `wire-dispatch-budget-hook.mjs` and `wire-slicing-hook.mjs` (they patch the table row instead of an anchored text insert into `hooks.json`).

Pins close a class, not one case: the set of matcher tokens of every dispatcher family entry must equal the set of `TOOLS` keys of that family (a tool in the table but in no matcher is the NotebookEdit failure again; a tool in a matcher but not in the table is refused by a pin). At run time an unknown tool reaching the dispatcher exits 1 with a visible warning (no guard would have run for it today either).

### 1.4 Codex and Antigravity

They keep their own manifests and adapters (ADR-0127: separate hooks). `codex-hooks.json` registers `codex-pretool-guard.mjs`, which already spawns the guard scripts (`codex-pretool-guard.mjs:545-589`, lifecycle at `:611`); the Antigravity core selects guard scripts by tool name. Therefore every guard file KEEPS its direct-invocation tail (`isDirectInvocation(import.meta.url)`) and its exit codes; the extraction in section 2 only moves the body into an exported function that the tail calls. Neither adapter file is edited by any slice. Using the evaluators inside those adapters is a possible later change, outside this design.

## 2. The guard contract and the per-call cache

### 2.1 Contract

```text
export async function evaluatePreToolUse(input, ctx) -> { exitCode: 0|1|2, stdout: string, stderr: string }
```

- `input` is the parsed stdin object (the dispatcher parses stdin once; a parse failure is handled per guard exactly as today, section 3.3). `ctx` = `{ raw, env, cwd, runner, scope, cache, trace }`.
- Never calls `process.exit`, never writes to `process.stdout`/`stderr`, never reads fd 0. Side effects on disk are allowed exactly where the guard has them today.
- Mechanical extraction, no rule edit (GF-10): `lib/guard-run.mjs` (new, ~30 lines) exports `exit(code)` (throws a private `GuardExit`), `err(text)`/`out(text)` (append to buffers) and `runGuardBody(fn, ctx)` which catches `GuardExit`. In an extracted body `process.exit(n)` becomes `exit(n)`, `process.stderr.write(x)` becomes `err(x)`, `readFileSync(0, ...)` becomes `ctx.raw`. Module-level state that depends on the call (`releaseTagAncestryNotice` in `guard-push.mjs:34`, top-level `const` read from `process.env`/`process.cwd()`) moves inside the function. The direct tail becomes `process.exit((await evaluatePreToolUse(parsed, ctxFromProcess())).exitCode)` after replaying stdout/stderr, so the standalone process is byte-identical (proved per guard by a spawn-versus-evaluate equality test; the guard's own `.test.mjs` stays untouched and green).
- Importing a guard module must stay side-effect free: the stand-down `process.exit(0)` lines (`guard-testpath.mjs:141`, `guard-devplan.mjs:170`, ...) are already guarded by `isGovernanceHookEntry`, so they do not run on import; the dispatcher replaces them by the `standDown` flag.

### 2.2 Per guard: today and what it needs

| Guard | Today | Needs | Stand-down | Slice |
|---|---|---|---|---|
| budget | `evaluateDispatchBudgetGuard` returns `{exitCode, stderr, stdout}` (`:557`); tail `:739`; malformed stdin exits 0 (`:748`) | wrapper only; the stdout flush at `:754` is the dispatcher's job | exit0 | S1 |
| lifecycle-ready | `main(rawInput, deps)` returns code, writes stderr through `writeErrorFn` (`:49`); `evaluateLifecycleReadyGuard` returns `{exitCode, stderr}`; malformed input is a refusal (`blocked()`, `:57`); `--runner` required | wrapper; `ctx.runner` replaces argv; `--consume-owned-verification-guard` stays a direct-only path | own | S1 |
| handover-size | `evaluateHandoverSizeGuard(input, {rootDir})` (`:140`) | wrapper | exit0 | S1 |
| slicing | `evaluateSlicingGuard(input, options)` (`:623`); stdout JSON (additionalContext) on Task | wrapper | exit0 | S1 |
| advisor-prohibition | `evaluateAdvisorProhibitionGuard` (`:51`) | none (single entry, stays direct) | exit0 | n/a |
| testpath | script body `:151-404`, 7 exit sites, reads fd 0 | extraction by the shim | exit0 | S2 |
| devplan | script body `:381-565`, 16 exit sites | extraction | exit0 | S2 |
| consent-lock | script `:81-114`, exit 2 at `:114` | extraction | exit0 | S2 |
| el01-tripwire | script `:302-605`, 17 exit sites | extraction | exit0 | S2 |
| gate-strength | block `:326-613` guarded by `argv[1]` endsWith (so importing runs nothing); GS-6 and private-state refusal precede the marker check (`:351-374`) | extraction; the `argv[1]` test becomes the direct tail; ledger appends (`:249`, `:306`) stay inside | own | S2 |
| worktree-isolation | script `:25-53`: one `git rev-parse` spawn, exit 0/1 | extraction; the spawn becomes a cache read (2.3) | exit0 | S2 |
| git | whole file is the body (`:27-899`), 9 exit sites; unenrolled path blocks dangerous union (`:62-71`) | extraction; keep both branches | own | S4 |
| push | body `:66-849`, parts 1-3 already modules; `emit`/`allowExit` wrap `process.exit` (`:36-63`) | extraction (shim replaces both helpers' exits) | exit0 | S4 |
| dispatch | helpers exported, body inline `:458-976`; 330 s budget; spawns | extraction; largest single guard | exit0 | S5 |
| native-goldfish-host | separate entry, not in a family | none | n/a | n/a |

### 2.3 Per-call read cache (`ctx.cache`)

Lives in dispatcher memory for one call; never written to disk; dropped at exit. Reached only through helpers, so a guard that does not use them sees no cache (zero semantic change) and adoption is incremental.

| Cached within one call | Why safe |
|---|---|
| `observeGovernanceScope({rootDir})` result (today 9 observations per Edit, each several lstat/realpath/open calls, `governance-scope.mjs:57-103`) | one observation per call, taken before the first guard; the scope cannot change inside the call except by a guard that enrolls, and none does |
| `git rev-parse --git-common-dir` / `--show-toplevel` / `HEAD` for `cwd` | one value per call; a guard that moves HEAD does not exist on the PreToolUse path |
| parse of project JSON files read by several guards (guard config, pipeline state, manifest) keyed by absolute path | invalidated by `ctx.cache.afterWrite(path)` which every guard write calls |
| `lstat`/`realpath` of the target path and its existing ancestors | same invalidation |

Never cached: anything a guard in this call may have written (budget counter, ledgers, override requests, dispatch records: invalidated, not kept); any result obtained with `fresh: true` (`dispatch-record-lane.mjs:310`); wall-clock reads; the process-local DACL memo stays as is; results of a spawn with side effects; failures other than ENOENT/ENOTDIR on a read-only probe.

## 3. Union parity

### 3.1 Host semantics being reproduced (from the `hooks.json` header and the adapters)

exit 0 allow; exit 2 blocks and stderr goes to the agent; exit 1 allows and stderr goes to the user; stdout JSON is read by the host; every command of a matcher runs and any exit 2 blocks; a guard that crashes exits 1 (Node's uncaught-exception code), which is an allow with a warning; timeouts are per command. The Codex adapter already implements the same union over spawned guards (`codex-pretool-guard.mjs:573-588`: 2 is a denial, 1 a warning, other statuses fail closed) and is the second reference.

### 3.2 Dispatcher algorithm (D1 option A)

1. Read stdin once. Look up `TOOLS[tool_name]`; unknown tool: exit 1, one stderr line.
2. Observe the governance scope once (`ctx.scope`).
3. For each guard in table order: skip it when `standDown === "exit0-unenrolled"` and the scope does not require enforcement; otherwise `import()` its module lazily (only the guards of this tool load: Read loads 3 modules instead of 3 processes of 3 graphs) and run `evaluatePreToolUse` inside try/catch.
4. Aggregate: `exitCode` = 2 if any guard returned 2, else 1 if any returned 1, else 0. `stderr`: on 2 the refusing guards' stderr in table order (D3 option A); on 1 the warnings in order; on 0 empty. Each guard's own text is passed verbatim (the guards already prefix `BLOCKED (guard-x)`).
5. `stdout`: guards that print JSON (budget grant/checkpoint notices, slicing advice, both on Task): parse each; merge `hookSpecificOutput.additionalContext` by joining with a newline; a `permissionDecision: "deny"` wins; any other key set by two guards makes the dispatcher exit 2 naming both guards (fail closed, never silently pick one). How the host merges two hooks that both emit additionalContext is unmeasured; the dispatcher defines concatenation.
6. Write stdout (with flush before exit, as `guard-dispatch-budget.mjs:753-754`), then stderr, then exit.

### 3.3 Cases

| Case | Today (separate processes) | Dispatcher |
|---|---|---|
| malformed or empty stdin | each guard decides: most exit 0 (fail open: `guard-testpath.mjs:156`, `guard-git.mjs:40`, `guard-push.mjs:87`), lifecycle refuses (`:57`), budget exits 0 (`:748`) | the guard's own `evaluate` receives `ctx.raw` and `input === null` and decides identically; the dispatcher never short-circuits on a parse failure |
| a guard throws | uncaught: exit 1 with the stack, an allow with a warning | catch, record exit 1 and the first stack line as that guard's stderr; the other guards still run. Making a throw fail closed is a rule change and is NOT done; recorded as an observation for the PO |
| a guard module fails to import | that process alone exits 1 | lazy per-guard `import()` in the same try/catch: only that guard degrades |
| budget must count every call | own process, runs whatever another guard does | `mustRun`: run first for every tool that has it (the host gives no order guarantee between parallel hooks, so any order is parity-valid; if the host in fact serialises in file order, the twin-state comparison reveals any dependency), never skipped, own try/catch; the parity test asserts the counter file is identical in both runs for refused calls |
| unenrolled repository | 11 guards exit 0, git still blocks the dangerous union, gate-strength still protects the live plugin root | same, through `standDown` (F4) |
| exit-1 warnings plus a refusal | user sees warnings, agent sees the refusal | D3 |

### 3.4 Timeouts

A synchronous guard cannot be interrupted in the same process, so a per-guard timeout cannot be enforced in-process. Mechanism: (a) the family entry's host timeout is the sum of its members' timeouts (1.2), so the host still ends a hung dispatcher; (b) the dispatcher checks a deadline before each guard and, when the deadline is gone, skips the rest with exit 1 and a message naming the skipped guards, except `mustRun` guards, which run first anyway; (c) guards that spawn children keep their own `spawnSync` timeouts (git, push). What the host does when a hook times out (allow or block) is unmeasured; the parity test includes a hung-guard fixture so the behaviour is at least pinned for the dispatcher. Known regression risk: a hang in an early guard now also costs the verdicts of the later ones (today each runs in its own process). S1 therefore orders guards by risk of hanging (git/push/dispatch last) only where today's order does not forbid it; today's order is kept for all others.

### 3.5 The parity test (`hooks/pretool-dispatch.parity.test.mjs`, new, S1 then extended per slice)

For every cell of a fixed matrix, run (a) the separate guard scripts as separate processes with identical stdin, env and cwd, aggregated by a reference oracle written in the test from the host semantics in 3.1 (not from the dispatcher), and (b) the dispatcher once on a twin fixture; assert equal `exitCode`, equal stderr blocks in table order, equal merged stdout, and byte-equal side-effect state (budget counter file, override/denial ledgers, seeded requests) between the twin fixtures.

| Axis | Values |
|---|---|
| tool | one representative per family member: Edit, Write, NotebookEdit, Bash (plain, `git commit`, `git push`), PowerShell, Read, Grep, Glob, Task, Agent, Workflow, TodoWrite, WebFetch, SendMessage |
| state | unenrolled; enrolled and ready; enrolled, bootstrap not ready; allowed input; one input per guard that makes that guard refuse; two guards refusing at once; an exit-1 warning alone; warning plus refusal; malformed stdin; empty stdin; a subagent identity with a budget at the cap |
| injected | a guard that throws; a guard that fails to import; a guard that never returns (deadline) |

Size: about 45 cells after removing combinations no guard distinguishes (each cell costs one dispatcher run plus one process per guard of the tool, about 3-9); the budget is a per-cell time cap, with the Windows run reported separately. The same matrix is the acceptance run for S3, S4, S5.

## 4. Pin inventory (no assertion weakened)

Measured: 56 test files mention `hooks.json`. Groups:

### 4.1 Parse the Claude PreToolUse array (8): restated, each at least as strong

| Suite | Asserts today | New shape | Restated assertion |
|---|---|---|---|
| `hooks/hooks-manifest-shape.test.mjs:99-138` | wrapper shape, handler shape, every `command` names an existing script | green (dispatcher entries have the same shape; the dispatcher script exists) | add: every guard module named in the table exists on disk (the check the old per-guard commands gave) |
| same `:140-150` | worktree entry matcher names Task, Agent, Workflow | RED (command no longer includes `guard-worktree-isolation.mjs`) | `TOOLS.Task`, `TOOLS.Agent`, `TOOLS.Workflow` each contain `worktree`; D4 matcher contains the three tokens |
| same `:152-162` | advisor registered exactly once, deepEqual command | green (single entry unchanged) | none |
| `hooks/guard-gate-strength.test.mjs` GST07 `:152-166` | exactly one PreToolUse wiring includes `guard-gate-strength.mjs`; matcher names Edit, Write, NotebookEdit | RED | for each of Edit, Write, NotebookEdit: `guardsForTool(tool)` contains `gate-strength` exactly once AND the D1 matcher names the tool |
| `hooks/lifecycle-gate-satisfiability.test.mjs` LGS01 `:91-109` | at least 2 entries wired; tools Bash, PowerShell, Edit, Write, NotebookEdit covered; each command has `--runner claude` | RED (count and `includes`) | for each of those tools `lifecycle` is in `guardsForTool`; every family entry that carries tools of the table has `--runner claude` in its command |
| `hooks/notebook-write-coverage.test.mjs` NB02 `:108-123` | every write matcher names NotebookEdit; at least 3 write matchers; the slicing advisory entry is exactly `Task\|Agent\|Workflow\|TodoWrite` | the count `>= 3` goes RED (one write entry now); exact D4 string stays green | count replaced by: the nine write guards are each present for each of Edit, Write, NotebookEdit (27 cells, stronger than the old floor); no-NotebookEdit matcher check kept verbatim |
| `lib/pins/claude-windows-greenfield-lifecycle-not-walkable.test.mjs` V-10 `:891-926` | a PreToolUse entry running `guard-dispatch.mjs` has a matcher containing Task, Agent, Workflow; RED-proof fixtures | RED | `guardsForTool` of each of the three contains `dispatch`; the RED-proof fixtures are rebuilt as table-shaped fixtures with the same three negatives (missing Workflow, wrong script) |
| `lib/pins/powershell-bypasses-onboarding-read-boundary.test.mjs` `:187-191` | lifecycle registered, matcher regex per tool incl. PowerShell | RED | `guardsForTool("PowerShell")` contains `lifecycle`, and the D2 matcher names PowerShell |
| `lib/pins/gh-delivery-classifier-is-not-wired.test.mjs` `:122-127` | a Bash-matching entry's command includes `guard-push.mjs` | RED | `guardsForTool("Bash")` contains `push` and the D2 matcher names Bash |
| `harness/scripts/wire-dispatch-budget-hook.test.mjs` (and `wire-slicing-hook.mjs`) | anchored insert into `hooks.json` text; `SURFACE_ID = hook:<hooks.json>:PreToolUse:<matcher>:<command>` | the anchors no longer exist: obsolete as written | rewritten against the table row (idempotent add of a guard id to the right tool lists); `SURFACE_ID`s re-pointed at the table path and registered in both capability inventories |

The eight parsers measured are the seven suites above that read the array plus `wire-dispatch-budget-hook.test.mjs`; `wire-slicing-hook.mjs` is covered by the same rewrite.

### 4.2 Enumerate hook names from the wiring (2): restated

| Suite | Asserts today | Restatement |
|---|---|---|
| `hooks/hook-governance-scope.test.mjs:75-79` | every `hooks/<name>.mjs` found in a `command` of the three manifests is in the source-scope runtime inventory | the walk also reads the table's guard modules (otherwise the nine guards silently leave the check); the dispatcher and the table are added to the inventory |
| `lib/pins/pipeline-hooks-act-in-repositories-that-never-opted-in.test.mjs:24-39` | every wired hook acts on nothing in a repository that never opted in | same: table-derived names added; plus the dispatcher itself is run in an unenrolled fixture and must change no file (git still blocks the dangerous union, unchanged) |

### 4.3 Green by construction (unchanged files and events), to be re-run, not edited

Suites reading only `SessionStart`, `SubagentStart`, `SubagentStop`, `Stop`, `PostToolUse` (`staleness-check.test`, `session-start-runner-identity.test`, `claude-session-start-emits-codex-transcript-recovery-hint.test`, `every-dispatch-pays-a-bootstrap-receipt-detour.test`, `guard-dispatch.test` and `guard-dispatch.mjs` (SubagentStop registration), `native-goldfish-host-state.test` through `declaredStopTimeoutMs`, `claude-background-goldfish-is-host-committed-at-subagent-stop.test`); suites that read the Codex manifest or the Antigravity manifest (`codex-pretool-guard.test`, `antigravity-pretool-guard.test`, `install-agy*.test`, `antigravity-topology-refresh-host.test`, `guard-slicing.test` `:760`, `:794`, `:845`); suites naming `hooks.json` only as a protected/kernel/attested path (`guard-gate-strength-gmw.test`, `guard-maintenance-window*.test`, `guard-maintenance-window-kernel-closure.test`, `installed-plugin-attestation*.test`, `public-core-observation.test`, `scratch-must-remain-writable-across-lifecycle-states.test`, `project-uninstall*.test`, `project-onboarding-v3.test`, `physical-scratch-boundary.test`). One exception inside this group: attestation suites that hash the plugin tree change their expected file list when new plugin files are added; that is a re-baseline of a generated list, not a weaker assertion.

### 4.4 Generated surfaces to regenerate

`docs/enforcement.md` and its generator (`generate-enforcement-doc.mjs:20-92` reads `hooks.json` rows), `docs/product-capability-inventory.json` and `plugins/pipeline-core/reader-inputs/product-capability-inventory.json` (43 hook-surface mentions each), the architecture map and boundary registrations for every new source file, `harness/verify-suites.json` (protected, TP-13) for every new suite.

## 5. The verdict receipt (Decision 3)

### 5.1 Scope and shape

A receipt records a POSITIVE observation of a stable fact and the identity of every object the observation read. A reader honours it only when every bound identity matches the current identity and the bound is not exceeded. It is an optimisation of the native observation, never a second authority: a miss means "do what is done today".

| Fact | Consumer (hook path) | Bound identity | Slice |
|---|---|---|---|
| F1 DACL/owner of a private-tree object | `assessWindowsPrivatePath` / `observeWindowsPrivatePath` (`windows-private-state.mjs:257`, native call at `:233`, ~0.35 s); hook-path call sites include `governance-scope.mjs:426` (`privatePath`, used at `:208`, `:237`, `:359`) and the dispatch-record lane (`dispatch-record-lane.mjs:310`, `fresh: true`) | path, dev, ino, type, ctimeNs | S6 |
| F2 governance scope | `observeGovernanceScope` (`governance-scope.mjs:442`) | for the claim and proof files read: path, dev, ino, ctimeNs, size, mtimeNs; for the objects whose absence mattered: the recorded absence | S6, only if the S1 trace shows the per-call cache is not enough |
| F3 plugin attestation | `installed-plugin-attestation-host-core.mjs` receipt read and file hashing (`:140-147`, `:551`) | per attested file: path, ino, ctimeNs, size, mtimeNs; the verdict is the already-verified hash set | S6, only if measured worth it |

The call-site list for F1 is a starting point; S6 begins by counting native observations per tool call with the existing trace counters (`nativeObservationStats()`, `windows-private-state.mjs:224`) so the receipt is wired only where a native call actually happens.

### 5.2 Location and format

`<git-common-dir>/agent-pipeline/verdict-receipt/<sha256(fact + canonical subject)>.json`, one small file per entry (no read-modify-write of a shared file, so concurrent subagents cannot lose each other's entries). The tree `.git/agent-pipeline/` is the Pipeline's private tree: agent Edit/Write is refused there (`guard-gate-strength.mjs:360-374`, no override) and shell scripts naming it are refused (`GUARD-CONTROLPLANE-SCRIPT`).

```text
{ "schema": "pipeline.verdict-receipt.v1", "fact": "dacl" | "scope" | "attestation",
  "subject": [ { "path": <absolute, normalised>, "type": "file"|"dir"|"absent", "dev": "<bigint>", "ino": "<bigint>",
                 "ctimeNs": "<bigint>", "size": <n>, "mtimeNs": "<bigint>" } ... ],   // size/mtimeNs only for content facts
  "result": { <the observation as recorded, secure verdicts only> },
  "observedAtMs": <n>, "pipelineVersion": "<plugin version>", "mac": "<hex, D2 option B>" }
```

Write: temp file in the same directory, then rename; on Windows a rename over a file another process holds open can fail, so retry at most 3 times with short waits, then give up silently (the receipt is optional). Maximum size 64 KiB; larger or unparsable = miss.

### 5.3 Bound identity: how file id and ctime are read

| Platform | dev | ino (file id) | ctime | Notes |
|---|---|---|---|---|
| NTFS (Windows) | `fs.lstatSync(p, {bigint:true}).dev` (volume serial) | `.ino` (64-bit file index) | `.ctimeNs` | ADR-0127 records, from the hook bench, that an ACL grant and an ACL removal both move the file's ctime while file id and mtime stay. Whether `ctimeNs` read through Node is the same ChangeTime the bench saw is UNMEASURED here: S6 step 1 is a Windows run that applies a grant, a removal and an inherited-ACE propagation to a file and a directory and prints `ctimeNs` before and after; if any of the three does not move it, the DACL fact is not cached. `ino === 0n` (ReFS, network shares) means no identity: miss, as `windows-private-state.mjs:312` already does. |
| Linux, macOS | same call | `.ino` | `.ctimeNs` (moves on chmod, chown, setfacl, xattr, link-count change) | Only F2/F3 apply (no native DACL call exists there). |

### 5.4 Bound and invalidation

| Rule | Detail |
|---|---|
| 4 hours | honoured only when `0 <= now - observedAtMs <= 4 * 3600 * 1000`; a clock that moved backwards (`now < observedAtMs`) counts as expired; the stored expiry is never trusted, the reader recomputes from `observedAtMs`. |
| identity | every `subject` element re-read with `lstat` at the use; any difference in dev, ino, type, ctimeNs (and size/mtimeNs for content facts) is a miss and the entry is deleted. An ACL change on any object moves its ctime, so it is seen at the next use, not at expiry. |
| never recorded | a refusal, an `unavailable` status, a partially parsed observation, an observation whose identity changed while the native call ran (same rule as `windows-private-state.mjs:281`). |
| version | a different `pipelineVersion` or schema is a miss. |
| explicit purge | `hardenWindowsPrivateDirectory` (`windows-private-state.mjs:573`) deletes entries under its path before and after its own ACL write. |
| `fresh: true` | keeps bypassing the receipt. The only such site (`dispatch-record-lane.mjs:310`) judges a file it has just created, so a prior receipt cannot exist for it; allowing the receipt there needs a per-site review and is not part of S6. |

### 5.5 Fail-closed fallbacks and trust

Any of: unreadable file, bad JSON, wrong schema, oversize, `ino === 0n`, unreadable subject, failed MAC, write failure, lock contention, unknown platform: behave exactly as without a receipt (native observation, then try to record). The receipt module never throws into a guard and never blocks a call.

Trust (D2): a foreign principal who can already write the private tree can also write the ledgers the guards trust, so receipts do not widen the attacker set; but the DACL fact exists precisely to detect such write access, and an unkeyed receipt can be forged by that principal together with the then-current ctime. Option B closes it with a MAC (HMAC-SHA-256 over the canonical entry) keyed by a per-user key file outside the repository (machine plane, `machine-plane.mjs`), created owner-only; the key's own protection is established natively once at creation and by a mode check at use on POSIX. A same-user or administrator attacker is outside this threat model with or without a receipt.

### 5.6 Hit rate and risks specific to directories

A directory's ctime moves when an entry is added or removed, which is why the process-local memo leaves timestamps out of its key (F6). A ctime-bound receipt for `.git/agent-pipeline` and its churning subdirectories will miss often; those misses fall back to the native call (today's cost) and never to a weaker check. Receipts are therefore wired first for FILES (claim, proof, ledger heads) and for directories whose children change rarely; S6 reports per-object hit rates from the trace before any further widening. The 4-hour figure is an upper bound, not a promise.

### 5.7 Kernel closure (ADR-0058) and the security-decision procedure

- New kernel files: `hooks/pretool-dispatch.mjs`, `hooks/pretool-guard-table.mjs`, `lib/guard-run.mjs` (S1) and `lib/verdict-receipt.mjs` (S6) go into `NEVER_LIFTABLE_KERNEL_PATHS` (`guard-maintenance-window-kernel-paths-a.mjs` or the part the closure test names). `guard-maintenance-window-kernel-closure.test.mjs` GMWKC01 then demands every first-party module they import to be a kernel path; the dispatcher imports guards through a computed `import()`, so it needs a `DYNAMIC_IMPORT_EDGES` entry whose alternatives are exactly the table's guard modules (GMWKC09 shape), and GMWKC03 requires the entries in `docs/guard-maintenance-window-threat-model.md`. S1 sizes this by running the closure test once and listing what it reports.
- The receipt is a security-decision change: an ADR-0127 addendum and a register entry (D2) exist BEFORE S6 code. The receipt directory is added to the private-state write-refusal list and to the kernel/threat-model prose in the same slice.

## 6. Slice plan (order S1, then S2 and S6-design in parallel, then S3, S4, S5, then S6 code)

All slices run in a clone, test-first; hooks.json is protected (TP-4) and its edit is one signed override ceremony per Edit call (root `CLAUDE.md`); `harness/verify-suites.json` is TP-13. Estimates are tool calls for one dispatch; a slice marked "split" is expected to need two.

| Slice | Content | Write scope (exact) | Targeted suites | RED case | Est. |
|---|---|---|---|---|---|
| S1 foundation, not wired | `lib/guard-run.mjs`; `hooks/pretool-guard-table.mjs` (all tools, all guards, comments carried over); `hooks/pretool-dispatch.mjs`; wrappers (not edits) for the five guards that already have evaluators, via the table `evaluate` field; parity test for the cells reachable with those five guards; kernel list and docs registrations; Windows bench script for the later comparison | the four new files; `hooks/pretool-dispatch.parity.test.mjs`; `plugins/pipeline-core/lib/guard-maintenance-window-kernel-paths-a.mjs` (or the kernel part); `docs/guard-maintenance-window-threat-model.md`; `harness/verify-suites.json` registration (protected route) | the parity test; `guard-maintenance-window-kernel-closure.test.mjs`; `hooks-manifest-shape.test.mjs` | parity test with a dispatcher that is absent, then a dispatcher that stops at the first refusal (D1 A): the budget-counter cell must fail | 140 |
| S2 extract the write-family and worktree guards | exit-shim extraction of testpath, devplan, consent-lock, el01, gate-strength, worktree-isolation; direct tails unchanged; per-guard spawn-versus-evaluate equality cases; parity cells for Edit/Write/NotebookEdit and Read/Grep/Glob | the six `hooks/guard-*.mjs` files; the parity test (cells added); their kernel registrations if the closure test asks | each guard's own suite (unchanged, must stay green): `guard-testpath.test`, `guard-testpath-gmw.test`, `guard-devplan*.test` (3), `guard-el01-tripwire.test`, `onboarding-consent-guard.test`, `guard-onboarding-consent-lock.test`, `guard-gate-strength*.test` (6), `notebook-write-coverage.test`, `lifecycle-denial-loop-guard.test`; plus the parity test | evaluate-versus-spawn equality on each guard's refusing input, before the extraction exists | 150 (split into S2a: testpath/devplan/consent/el01, S2b: gate-strength/worktree) |
| S3 wire D1 and D3 | `hooks.json` entries D1 and D3 (13 PreToolUse entries to 10 at this point; the budget and worktree matchers and the Bash/PowerShell/Read/Grep/Glob lifecycle matcher lose the moved tools; one contiguous Edit over the PreToolUse array is one signed ceremony, and S4 and S5 each need one more); pin restatements of section 4.1/4.2 for the tools moved so far; enforcement-doc generator; wire-script rewrite; inventory regeneration; Windows run of the bench: enrolled project, Edit/Write/Read, before/after | `plugins/pipeline-core/hooks/hooks.json`; the restated tests listed in 4.1/4.2; `harness/scripts/generate-enforcement-doc.mjs`, `docs/enforcement.md`; `harness/scripts/wire-*-hook*.mjs`; both capability inventories | all suites of 4.1, 4.2, `check-doc-contracts.test`, parity test, kernel closure | the restated pins run against the OLD hooks.json first (must be green: they are stronger, not different), then against the new one | 150 |
| S4 extract git and push, wire D2 | extraction of `guard-git.mjs`, `guard-push.mjs` (parts 1-3 untouched); D2 entry; parity cells for Bash/PowerShell incl. commit and push shapes | the two guard files; `hooks.json`; parity test; pin files whose tools move | `guard-git*.test` (7), `guard-push*.test` (14), `gh-delivery-classifier-is-not-wired.test`, `powershell-bypasses-onboarding-read-boundary.test`, parity test | evaluate-versus-spawn equality on a refused force-push and on the unenrolled dangerous-union path | 170 (split) |
| S5 extract dispatch, wire D4 and D5 | extraction of `guard-dispatch.mjs` (976 lines: keep every file at or below the 1000-line bound); slicing/budget stdout merge cells; D4, D5 entries; the 330 s family timeout | `guard-dispatch.mjs`; `hooks.json`; parity test; the V-10 pin | `guard-dispatch*.test` (7), `guard-slicing.test`, `guard-dispatch-budget*.test`, `claude-windows-greenfield-lifecycle-not-walkable.test`, parity test | two-guards-both-emit-additionalContext cell on Task | 160 |
| S6 verdict receipt (after D2 and the ADR addendum) | step 1 Windows ctime measurement (section 5.3); `lib/verdict-receipt.mjs`; integration into `windows-private-state.mjs` observe path (F1) first; F2/F3 only if measured; private-state write refusal and kernel/threat-model registrations | `lib/verdict-receipt.mjs` and test; `lib/windows-private-state.mjs`; `lib/guard-gate-strength-core.mjs` (refusal list); kernel part; `docs/adr/0127-...md` addendum; `docs/state.md` register entry | new receipt suite; `windows-private-state*.test`; `governance-scope*.test`; kernel closure | identity-changed-then-reused (ctime moved) must be a miss; backwards clock must be a miss; a refusal must never be recorded | 150 |

Dependencies: S3 needs S1+S2; S4 and S5 need S3's pin restatement pattern; S6 is independent of S2-S5 except for the shared kernel registration (rebase point) and may start after the ADR addendum.

## 7. Risks and what stays unmeasured until a Windows run

| Risk / unknown | Why it matters | How it is closed |
|---|---|---|
| Whether the host runs a matcher's hooks concurrently. If it does, the nine processes overlap today and a serial dispatcher may not win wall time even though CPU and process starts drop. | the premise of ADR-0127 is process cost; wall time is the user's cost | S3 bench on an enrolled Windows project: Edit, Write, Read, before and after, 20 runs each, median and max |
| Host default hook timeout; host behaviour on a hook timeout; how the host merges stdout of two hooks | section 3.4, 3.2 step 5 | read from the host documentation in S1 and pinned by the parity hung-guard and double-stdout cells |
| Node `ctimeNs` equals the NTFS ChangeTime of the ADR bench; behaviour for inherited-ACE propagation | the whole DACL receipt depends on it (5.3) | S6 step 1; no caching of F1 if any of the three changes does not move ctime |
| Directory ctime churn lowers the receipt hit rate | the saving on Edit may be smaller than 0.35 s | per-object hit counters (5.6) before widening |
| Module graph cost is shared, not removed: the dispatcher still loads each needed guard's graph once per process | the 0.4-1.2 s per hook is mostly graph load; a family loads its guards' graphs in one process but they still load | S1 bench measures one dispatcher against the nine processes; if the graphs overlap (they import the same libs), the saving is larger than the process count suggests |
| A hang or crash in one guard now affects the others' verdicts | section 3.4 | lazy import per guard, try/catch per guard, deadline check, parity cells |
| An extraction subtly changes a guard (an exit site missed, module state moved) | rules must not change | mechanical shim only, per-guard evaluate-versus-spawn equality, each guard's own suite unchanged |
| PowerShell has no budget/worktree guard, Agent has no budget guard (F2) | an existing coverage gap | kept bit for bit (parity), reported as an observation for the PO; not fixed here |
| hooks.json is read once per session | wiring only bites after a plugin update and a session reload | S3/S4/S5 closes include the reload step in their live-proof notes |
| Cost not yet seen: PostToolUse (6th Bash process), Stop and SessionStart hooks, `guard-dispatch`/host-commit phases (Decision 1) | not part of Decision 2 | out of scope; named so nobody assumes they are covered |
