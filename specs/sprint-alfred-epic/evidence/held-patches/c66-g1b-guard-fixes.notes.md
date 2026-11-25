# c66-g1b — GG-23 refuses a wildcard `git add`, the proof-wait guard re-reads the transcript, PowerShell admits the dispatch-briefing probe (C66)

**Apply order: this patch is a delta on the held patch c66b (the clone was based on the repository plus c66b). It does NOT apply to the real checkout until c66b is applied first**
(`git apply --check` against the real HEAD fails; against the c66b state it passes).
Criterion binding: AC-175 is the closest existing accepted criterion; the PRD and the Spec are unchanged.
The three fixes come from the verified findings of `specs/sprint-alfred-epic/plans/c66-greenfield-timesinks-plan.md`, section "Greenfield 070_10 reports" (F24, F13, F27).

## What it adds

- **F24 / GG-23** (PO decision 2026-11-25; the plan text calls it "GG-22", but that id is the shipped backlog status-flip rule, ids are append-only, so the new rule is `GG-23`).
  `git-dangerous-policy.mjs`: a new `UNION_BLOCKERS` entry after `GG-11`, backed by a small matcher object (the same `{ test }` shape `GG-11` already uses). Per `git add` segment (one line, up to the next `| & ;` or redirection) it refuses
  `-A`/`--all`, `-u`/`--update` (also short-flag clusters such as `-Av` and unambiguous long abbreviations such as `--al`) when no named pathspec is present, where a wildcard pathspec is: `.`, `./`, `.\`, `:/`, or a path whose
  first segment holds a glob character (`*`, `*.mjs`, `*/x`, `**/*.mjs`, `./*`). Flags stop being flags after `--`.
  Admitted: `git add <path>`, `git add -- <path>`, `git add -A -- <path>`, `git add -u -- <path>`, `git add -A <path>`, `git add -p`, a glob below a named directory (`src/*.mjs`, `./src/*.mjs`), a file named `-A` after `--`, and a quoted path (the quote stripping blanks it to `""`, which counts as named).
  The refusal names the repair `git add -- <path>`. GG-23 is not in the non-overridable set of `guard-git.mjs` (overridable like GG-11 in an enrolled project).
  `guardrails/git.md` and its vendored twin (byte-identical, `cmp` clean): new section `GIT-09a`, and the stale range text "GG-01…GG-16" corrected to "GG-01…GG-23".
- **F13**: `lib/guard/po-commands.mjs`. When `transcriptShowsPendingSigningCommand` finds no signing command, the refusing branch re-reads the transcript three more times, 200 ms apart (about 600 ms in all, synchronous through `Atomics.wait`); a command found on the first read returns at once.
  The `GUARD-PROOF-WAIT-COMMAND-NOT-SHOWN` text now names the token it looked for (the sign-intent request name or its proof name, the intent digest for a key-directory proof, the `authorize-critical`/`approve-critical` kind for a critical proof).
  The sibling-request derivation is now one helper shared by the matcher and the refusal text.
- **F27**: `lib/guard/powershell-dialect.mjs`: `READY_READ_ONLY_VERBS` for `dispatch-briefing.mjs` is `["binding", "probe"]` (the script's header describes `probe` as a dry-run readiness check). Still only in a ready session; every other verb stays refused.
- Tests (added to existing files, none weakened): `guard-git.test.mjs` 24 block and 14 allow `R23` cases; `three-runner-happy-path-with-two-po-approvals.test.mjs` two node:test cases (F13: found at once, flushed during the re-read window by a separate process that signals readiness first, refused only after the re-read, refusal names the token for three proof kinds;
  F27: probe and binding admitted when ready and refused when not ready, `build`/`apply` still refused).

## Checks (clone, one suite at a time)

RED before the first production edit (inside the clone):
- F27 case (first written in `g23-read-help.test.mjs`, identical assertions): tests 6, pass 5, fail 1 — "probe is admitted in a ready session", actual 2, expected 0.
- `guard-git.test.mjs`: 16 `R23 block` cases "exit 0 (expected 2); stderr missing GG-23". One allow case (a `git commit -m` quoting `git add .`) was a defect of my test, not of the guard: another commit rule refuses that commit; it was re-stated as `echo "never git add . or git add -A"` before the implementation.
- `three-runner-happy-path-with-two-po-approvals.test.mjs`: tests 37, pass 35, fail 1 — "a command flushed during the re-read window is found, not refused".

GREEN on the final state:
- `guard-git.test.mjs`: tests 1, pass 1, fail 0 (the file is one test over all its cases; exit 0, about 2 min).
- `three-runner-happy-path-with-two-po-approvals.test.mjs`: tests 38, pass 37, fail 0, skipped 1 (the pre-existing E-HOLD skip), exit 0.
- `g23-read-help.test.mjs` (unchanged by this patch): tests 5, pass 5, fail 0, exit 0.
- `c66-g1b-guard-fixes.check.test.mjs`: the patch exists, is non-empty and touches only files of the briefed scope.
- `save-patch.mjs ... scratch/agent-out/c66c`: `apply --check on scratch/agent-out/c66c: exit 0`.

## Not changed / not proven

- **Known red outside the write scope (needs a restatement, not done here):** `plugins/pipeline-core/lib/pins/gg11-admits-env-templates-and-test-fixtures.test.mjs`, case "git add . and -A behave as before (allowed by GG-11)", asserts `guard("git add .").code === 0` and `guard("git add -A").code === 0`.
  GG-23 deliberately refuses exactly those two commands, so that case goes red (measured in the clone: 52 of 53 pass). Its two assertions must become `code === 2` (the rule is now GG-23, GG-11 itself still does not match them). One case, two assertions; the file is not in the briefed scope.
- `g23-read-help.test.mjs` is in the scope list but deliberately untouched: its case count (5), its `caseCompletion` lists in `harness/verify-suites.json` and the augmentations file, and its measured assertion count (51) in `harness/scripts/check-verify-case-completion.test.mjs` are pinned outside the scope, so any added case or assertion there would turn those red. The F27 case therefore lives in the unpinned three-runner pin file.
- The matcher runs on the quote-stripped, lowercased command like every union rule: a quoted wildcard pathspec (`git add "."`) is blanked to `""` and counts as a named path. That is the guard's general, documented quote-stripping trade-off; no raw-string companion rule was added.
- By the briefing's literal wording, `git add . src/a.mjs` is admitted (a named pathspec other than `.` follows). `--no-ignore-removal` (an `-A` synonym), `..` and pathspec magic other than `:/` (for example `:(glob)*.mjs`) are not covered.
- GG-23 sits in the union, so a project that is not enrolled in governance gets it too, as a plain deny without override handling (as for every union rule). Enrolled projects use the usual `OVERRIDE GG-23` route.
- Pipeline-internal commits call git through `execFile` (for example `lib/agy-host-commit-execution.mjs`) and do not pass the Bash hook, so they are unaffected; confirmed by reading, not changed.
  No skill, agent, template or reference text tells an agent to run a wildcard `git add` (they all say `git add -- <paths>`); a search of lib/, scripts/ and hooks/ found only prose that forbids it and tests that run real git.
- The re-read costs about 600 ms on every refusal of `proof-wait.mjs`; a host that flushes later than that still gets the refusal, now with the named token.
- The full Verify was not run (Coordinator step). The two `git.md` twins stay byte-identical (`cmp` clean); a sync checker was not run beyond that.
