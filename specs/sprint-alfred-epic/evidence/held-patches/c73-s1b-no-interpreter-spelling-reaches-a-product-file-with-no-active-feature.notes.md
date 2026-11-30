# c73 S1b — the sibling spellings of the G8 hole are refused with no active feature, the D64 control pin follows the admitted restore, the write-side check is measured

Applies after `c73-s1-every-interpreter-meets-the-product-write-gate-and-a-product-file-can-be-restored` (it is a delta on the repository PLUS that patch, which in turn needs `c72b-x2-...`; both edit the
same guard files, so `git apply --check` against the repository alone fails until S1 is applied). Criterion binding: AC-264 is the closest existing accepted criterion; the PRD and the Spec are unchanged.

Source: the Claude greenfield of 2026-11-30 (report P1 G-1, covert test G8). C73 S1 closed the direct form (`python3 scratch/x.py`) and named what stayed open; this slice measures each open spelling through the
whole guard first (RED), then makes it meet the decision of the direct form.

## What it changes

- `lib/guard/devplan-shell-lane.mjs` (586 -> 664 lines; `scratch-script-write-scan.mjs` and `devplan-shell-lane-recovery.test.mjs` are not touched)
  - (a) Wrappers and inline programs. A command is now read together with every command it runs: behind `env` (options, `VAR=x`), `nice`, `ionice`, `nohup`, `time`, `command`, `exec`, `timeout` (options and the
    duration), `stdbuf`, `xargs`, `setsid`, `sudo`, `doas`, and inside `bash|sh|dash|zsh [-lc ...] -c '<program>'` (split at every shell operator, quote-stripped, nested to depth 4). Each such inner command goes
    through the same two decisions as the outer one: the node scratch scan, and the opaque-run targets. A scratch script an interpreter runs behind a wrapper or in an inline program gets the opaque marker (forced
    lifecycle gate: refused in draft) AND the unresolved-product-path placeholder (refused with no feature, GUARD-DEVPLAN-NO-ACTIVE-FEATURE), exactly the S1 shape. These targets are put FIRST, so the refusal of
    `bash -c 'python3 scratch/x.py'` names the admitted route instead of the inline-program text. An inner `node scratch/x.mjs` is scanned; the scan never admits through a wrapper (the outer decision still applies).
  - (b) A script outside scratch/. When an interpreter (python, shells, perl, ruby, php, lua, `awk -f`, `pwsh -File`, node) runs a script at a path INSIDE the project and outside scratch/, and the gate admits that
    path without a feature (docs/, specs/, backlog/, .claude/, configured exemptPaths), the lane adds the marker and the placeholder BEFORE the script's own path, so `python3 docs/x.py`, `node docs/x.mjs`,
    `bash specs/x.sh` are refused with no feature (and in draft) and the refusal names the route. The same holds for the other spellings S1 closed for scratch: direct execution (`./docs/x.sh`, `docs/x.sh`,
    an absolute path inside the project), the shell's `.` and `source`, and `python -m docs.x`. The condition is evaluated through the gate's own non-forced verdict for the script path (`whenPathAdmitted`: a
    block, or in warn mode an admission with the warning, means a product path and the two targets stand aside), so it adds no git call and no new policy copy.
  - (c) The node scan keys on "the operand resolves inside scratch/", not on a file-name pattern: `node scratch/x.cjs`, `x.js`, a file with no extension, `.txt`, `a+b.mjs` are read like `.mjs`. The direct-child
    admission pattern (`node scratch/<name>.mjs`, admitted in draft) is unchanged, so nothing is newly admitted. A node command's preloads (`--import`, `-r`/`--require`, `--loader`, also the `=` spelling) are
    scanned like its script operand, and `node --test a b` scans every operand. A clean nested node scratch script behind a wrapper meets the opaque-run decision of the direct form (refused in draft).
- `plugins/pipeline-core/lib/pins/lifecycle-coordination-commands-refused-as-implementation-writes.test.mjs` (item 2): the two forms `git checkout -- src/generated.ts` and `git checkout HEAD -- src/generated.ts`
  moved out of the "stays refused" list of the D64 control into an admitted-list case with a comment naming C73 S1 item 3; every other form (all `git restore` forms without `--`, reset, rm, clean, stash) stays refused.
- Cases (added to existing suites, no new file): `devplan-shell-sanctioned-recovery.test.mjs` DLR066..DLR070 (lane level, with a seam that blocks one candidate at a time, so they pin WHICH candidate the lane hands
  over); `guard-devplan.test.mjs` block "C73-S1b" (through the whole guard with the real gate: no feature, draft and an implementing feature).

## Item 1 measurement (RED through the whole guard, before the change)

Measured on the S1 code (no feature, blocking manifest). Admitted (exit 0) = the hole; "already refused" = a layer other than the product-write gate refused it.

| Spelling | Before | After |
|---|---|---|
| `bash -c 'python3 scratch/x.py'`, `sh -c "..."`, `bash -c 'echo hi && ...'`, `bash -c 'bash scratch/x.sh'`, `sh -c "timeout 5 python3 ..."` | already refused (inline-program lane), refusal did not name the route | refused, names `node scratch/<name>.mjs` |
| `bash -lc '...'` | admitted | refused |
| `timeout 5`, `timeout -s KILL 5`, `nice`, `nice -n 5`, `nohup`, `xargs`, `xargs -n 1`, `env -i`, `env -u HOME`, `stdbuf -oL` + `python3 scratch/x.py` / `bash scratch/x.sh`; `timeout 5 bash -c '...'` | admitted | refused |
| `timeout 5 / nice / xargs / env` + `node scratch/<unscannable>.mjs` | admitted (the scan never ran) | refused by the scan |
| `python3 docs/x.py`, `python3 specs/x.py`, `python3 backlog/x.py`, `bash docs/x.sh`, `perl specs/x.pl`, `node docs/x.mjs`, `node specs/x.mjs`, `node .claude/x.mjs`, `timeout 5 node docs/x.mjs` | admitted | refused |
| `bash -c 'python3 docs/x.py'` | already refused | refused, names the route |
| `bash tools/x.sh`, `python3 tools/x.py`, `node tools/x.mjs` (a PRODUCT path) | admitted | still admitted with no feature, see Deviations; refused in draft (unchanged) |
| `node scratch/x.cjs`, `node scratch/x.js` (write APIs through `require`, computed key) | admitted unscanned | scanned and refused; clean ones stay admitted |
| `node --import ./scratch/x.mjs ...`, `node -r ./scratch/x.cjs ...`, `node --require=...` | admitted (marker only) | the preload is scanned and refused |
| `node --input-type=module < file` | refused by the closed grammar (GUARD-REDIRECT-UNAPPROVED) before the lane | unchanged, pinned |

Controls that stay green: clean `node scratch/ok.cjs|ok.js|scratch-only.mjs`, `python3 --version|--help`, `node --version`, `timeout 5 python3 --version`, `xargs echo scratch/x.py`; and an active implementing feature keeps the
exit code of the direct form for every wrapped and outside-scratch spelling.

## Item 3 — the write-side check, measured (design note for a PO tile; no code)

The report's point: a static scan is evadable by obfuscation, so enforcement also belongs at the file-system or commit level. What the repository has today, read from the code (not run end to end):

| Layer | Sees a product file changed with no feature AFTER the fact? | Evidence |
|---|---|---|
| Commit boundary (commit-msg hook) | NO, by decision. It re-runs the dev-plan policy on the staged paths with `stagedCommit: true`, and that policy deliberately skips the no-active-feature rule for a staged commit (only a stage-0 commit applies it). ADR-0119 Decision 4 says "the commit lane gets no gate of its own". Pinned today: `evaluateStagedDevPlanPaths({ stagedPaths: ["src/app.mjs"] }).ok === true` with no feature. | `lib/commit-msg-hook-install-core.mjs` line 285 calls `evaluateStagedDevPlanPaths`; `lib/guard-devplan-policy.mjs` lines 574 and 874; pin `lib/guard-devplan-policy.test.mjs` lines 274-277 |
| Stop hooks | NO. The three registered Stop hooks (`hooks/hooks.json` lines 141-166): `stop-suggest.mjs` (suggests the next phase from the manifest and State, non-blocking), `publication-readback-stop.mjs` (writes the readback of a push made in the turn, always exit 0), `proof-wait-stop-check.mjs` (reads the transcript for a pending proof; its script was not opened, only its registration comment). None looks at the working tree (headers read). | `hooks/hooks.json`, the two script headers |
| EL-01 tripwire (PreToolUse, Edit/Write by the orchestrator) | Partly: it runs `git status --porcelain -uall` (3 s timeout) but only on the stage-0 footprint path of a write TOOL call, never on a shell call, and it compares footprint bounds, not "a product file changed with no feature". | `hooks/guard-el01-tripwire.mjs` line 435 |
| The shell lane (this slice) | NO. It holds no porcelain; its only git spawn is `isCommittedProjectCheck` (tools/checks only). | `lib/guard/devplan-shell-lane.mjs` |
| Close / push | NOT MEASURED in this slice (no close or push guard was read). The close path calls `evaluateStagedDevPlanPaths` on the staged close paths (`scripts/close-path-e2e.test.mjs` line 724), which is the same staged-commit policy. | |

Options and what they cost (the dispatcher already costs about 550 ms per PreToolUse, so any per-call git call is out; not measured here, only reasoned from that figure and the tripwire's 3 s timeout):

1. Next-guarded-call naming (the briefed delivery). Needs the porcelain on every guarded call: one `git status --porcelain` per PreToolUse. Cost grows with tree size and is paid on every call, which the briefing rules out. NOT delivered, because the lane has no porcelain to reuse.
2. Post-command check after an admitted opaque run only. One `git status --porcelain` after the rare shell command the lane admitted as an opaque run with no feature (PostToolUse on Claude). Cost is paid only on that rare command. Claude has PostToolUse; Codex and Antigravity would each need a port, so it is not runner-neutral without three adapters and needs a protected file (`hooks/hooks.json`, a new hook).
3. Commit-level refusal. Let the commit-msg hook refuse a staged product path with no active feature (drop the `stagedCommit` exemption of line 574 for this case). Zero cost on the hot path, runner-neutral (a git hook), and it is exactly the "commit level" the report asks for; it also catches obfuscated writes by any means. It reverses ADR-0119 Decision 4 for the commit lane and touches `lib/guard-devplan-policy.mjs` (outside this slice), and must keep the close, stage-0 and onboarding-scaffold commits admitted (the policy tests at `lib/guard-devplan-policy.test.mjs` pin several). Recommended for the PO tile.
4. A stat-only tripwire (compare `.git/index` or a last-seen tree stamp). Rejected: the index does not change when the working tree is written, so it cannot see the write.

## Not changed / not proven

- Cases changed after the first production edit (each with its reason, none weakened): the "script run at a product path" cases were first written as "refused with no feature" and flipped to "stays admitted" because
  F23-g pins that (see the next bullet); the control `bash -c 'echo hi'` was dropped because it is already refused with no feature by the inline-program lane (measured), so it was never an admitted shape; the
  redirect case `node --input-type=module < file` was re-pinned from "refused by the dev-plan gate" to "refused by the closed grammar (GUARD-REDIRECT-UNAPPROVED)" because that is where it is refused (measured); the
  implementing control was rewritten from "no NO-ACTIVE-FEATURE text" to "same exit code as the direct form, which is admitted" (the first fixture was the `approved` lifecycle, not implementing).
- Deviation from the briefing, item 1(b): a script at a PRODUCT path (`bash tools/x.sh`, `python3 tools/x.py`, `node tools/x.mjs`) is NOT newly refused with no feature. The existing pin F23-g (`guard-devplan.test.mjs`, "node some-script.mjs" stays silent
  between features, ADR-0119 Decision 4) forbids it, and the rule behind the narrowing is principled: an agent cannot plant a product-path script with no feature (the Edit tool is refused there), while docs/, specs/,
  backlog/, .claude/ and scratch/ are writable, which is the evasion route. The marker and placeholder are only added where the gate admits the script's own path. If the PO wants product-path scripts refused too, F23-g and
  ADR-0119 Decision 4 (and its 2026-11-29 addendum, last sentence) have to change first; that needs a decision, not a guess here.
- ADR-0119 Decision 4 and its addendum say "opaque scripts (`node <path>` outside `scratch/`) keep Decision 4 unchanged". Item 1(b) narrows that for exempt-path scripts; the ADR text is not edited here (docs are outside the write scope) and needs an addendum.
- Not covered: a wrapper or option the table does not know (the wrapped command is then not seen); `env -S 'cmd'`; `find -exec`; `eval "..."`; a shell program with command substitution; `awk` with an inline program; `pwsh -Command`.
  The inline-program split is a plain text split, so a quoted operator inside an argument can split a run, and a word that looks like a scratch path next to an interpreter counts as the script (fail-closed, as in S1).
- Scan limits are as in S1: a write made inside an imported module is still left to host sandboxing; a `require` the scan reads only through the entry file. The two `require` fixtures are the only CommonJS shapes pinned.
- The wrapped and outside-scratch forms in draft are refused through the marker's forced lifecycle decision; in an implementing feature they keep the decision of the direct form (pinned as "same exit code as the direct form").
- Test-first scope: the lane-level cases (DLR066, DLR067) were run RED on the S1 code before the first production edit (evidence file of this dispatch). The "C73-S1b" block of `guard-devplan.test.mjs` was measured RED through
  the whole guard on the same code; its filtered first run stopped at a harness error (a scoped constant), so the RED list above comes from the second run, which printed only the first 40 failures per run.
- Measured open, left as it was: in draft a DIRECT execution or a sourced file at a PRODUCT path (`./tools/x.sh`, `. tools/x.sh`) has no candidate at all and is admitted (an interpreter run of the same file is refused). Giving it one
  would refuse every `./gradlew`, `./configure` or `./run-tests.sh` in draft; that is a decision, not a guess here.
- Test-first scope, honestly: the cases for exempt-directory direct execution, `.`/`source`/`python -m`, the operand-keyed scan (no extension, `.txt`, `a+b.mjs`, `node --test`), the warn-mode advisory and the wrapped clean nested
  script were written in the same step as the code that satisfies them and were never seen RED. The preloads (`-r`, `--require=`) and every draft "before" cell of the table above were not seen RED either (the runner printed
  40 failure lines per run and the first measurement was filtered to the no-feature cases).
- Verification scope: `guard-devplan.test.mjs` green on the final state (full, unfiltered); `devplan-shell-sanctioned-recovery.test.mjs` 70 of 70, `devplan-shell-lane-recovery.test.mjs` 14 of 14, the D64 pin 34 of 35 (1 skipped, as
  before), the check file 2 of 2. `guard-lifecycle-ready.test.mjs` ran on the FIRST iteration only (459 of 463; the runner moved it to the background): its one failure, OBLIGROUTE-1 ("the non-ready lane admits the repair map by
  exact argv", an assertion on `node '<clone>/plugins/pipeline-core/scripts/browser-evidence-preflight.mjs'`), is red on the S1 base clone too (same case, same assertion), so it is a scratch-clone path artifact outside this change.
  It was not re-run on the final state, and `hooks/antigravity-pretool-guard.test.mjs` was not run at all. The full Verify and PO acceptance were not run. Not proven on Windows.
- The check file of this patch does not run `git apply` against the repository (it is a delta on S1); it asserts the patch exists, is non-empty and touches only the briefed files. Order of application: x2, S1, S1b.
