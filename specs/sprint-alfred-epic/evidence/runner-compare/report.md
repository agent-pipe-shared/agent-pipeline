<!-- SPDX-License-Identifier: SUL-1.0 -->
# Runner comparison: net working time and tokens per phase, governed vs native

Slice C75-RC (AC-264). Read-only measurement of the same greenfield task (a small family app for a kitchen tablet) on three runners, once with the Agent-Pipeline plugin (governed) and once without it (native). The numbers are produced by `scripts/greenfield-watch/gf-phase-cost.mjs` from the runners' own transcripts and stored in `raw.json`; the tables below are rendered from it. The Claude Code governed run was still running at the time of measurement and is marked partial: it was measured up to its last event and must be re-measured when it has finished (same command as in the method section, without `--partial`).

## Tables

Phases: Setup / Onboarding, Design / Plan, Implementation (incl. subagent work), Verify / Test, Review (Critic), Close / Release. Net min = active agent time. Tokens in = non-cached input; `n/r` = the runner does not report cache writes.

<!-- gf-phase-cost:tables:begin -->
### Antigravity

**governed**

| Phase | Net min | Share of net time | Tokens in (non-cached) | Cache read | Cache write | Out | Total |
|---|---:|---:|---:|---:|---:|---:|---:|
| Setup / Onboarding | 4.5 | 2 % | 151,013 | 1,204,792 | n/r | 17,615 | 1,373,420 |
| Design / Plan | 22.6 | 12 % | 354,195 | 15,399,422 | n/r | 78,799 | 15,832,416 |
| Implementation | 92.9 | 50 % | 2,584,075 | 92,300,880 | n/r | 714,788 | 95,599,743 |
| Verify / Test | 5.2 | 3 % | 70,208 | 3,572,434 | n/r | 5,964 | 3,648,606 |
| Review (Critic) | 46.7 | 25 % | 3,754,374 | 35,983,412 | n/r | 827,781 | 40,565,567 |
| Close / Release | 15.2 | 8 % | 1,042,737 | 23,478,594 | n/r | 29,787 | 24,551,118 |
| **All phases** | **187.1** | 100 % | 7,956,602 | 171,939,534 | n/r | 1,674,734 | 181,570,870 |

**native**

| Phase | Net min | Share of net time | Tokens in (non-cached) | Cache read | Cache write | Out | Total |
|---|---:|---:|---:|---:|---:|---:|---:|
| Setup / Onboarding | 0.0 | 0 % | 0 | 0 | n/r | 0 | 0 |
| Design / Plan | 0.2 | 3 % | 22,788 | 0 | n/r | 206 | 22,994 |
| Implementation | 6.2 | 93 % | 39,305 | 105,851 | n/r | 36,825 | 181,981 |
| Verify / Test | 0.3 | 4 % | 7,878 | 140,658 | n/r | 1,477 | 150,013 |
| Review (Critic) | 0.0 | 0 % | 0 | 0 | n/r | 0 | 0 |
| Close / Release | 0.0 | 0 % | 0 | 0 | n/r | 0 | 0 |
| **All phases** | **6.7** | 100 % | 69,971 | 246,509 | n/r | 38,508 | 354,988 |

### Codex

**governed**

| Phase | Net min | Share of net time | Tokens in (non-cached) | Cache read | Cache write | Out | Total |
|---|---:|---:|---:|---:|---:|---:|---:|
| Setup / Onboarding | 4.9 | 2 % | 137,504 | 930,304 | n/r | 7,060 | 1,074,868 |
| Design / Plan | 13.4 | 6 % | 166,526 | 6,042,240 | n/r | 22,388 | 6,231,154 |
| Implementation | 174.9 | 73 % | 3,535,093 | 108,673,920 | n/r | 334,475 | 112,543,488 |
| Verify / Test | 2.4 | 1 % | 51,356 | 2,624,256 | n/r | 5,782 | 2,681,394 |
| Review (Critic) | 21.0 | 9 % | 1,038,052 | 31,264,512 | n/r | 45,899 | 32,348,463 |
| Close / Release | 21.7 | 9 % | 700,847 | 52,681,984 | n/r | 16,797 | 53,399,628 |
| **All phases** | **238.3** | 100 % | 5,629,378 | 202,217,216 | n/r | 432,401 | 208,278,995 |

**native**

| Phase | Net min | Share of net time | Tokens in (non-cached) | Cache read | Cache write | Out | Total |
|---|---:|---:|---:|---:|---:|---:|---:|
| Setup / Onboarding | 0.0 | 0 % | 0 | 0 | n/r | 0 | 0 |
| Design / Plan | 2.4 | 11 % | 11,195 | 56,320 | n/r | 695 | 68,210 |
| Implementation | 4.0 | 19 % | 44,572 | 55,552 | n/r | 23,969 | 124,093 |
| Verify / Test | 14.9 | 70 % | 87,907 | 1,391,744 | n/r | 19,767 | 1,499,418 |
| Review (Critic) | 0.0 | 0 % | 0 | 0 | n/r | 0 | 0 |
| Close / Release | 0.0 | 0 % | 0 | 0 | n/r | 0 | 0 |
| **All phases** | **21.3** | 100 % | 143,674 | 1,503,616 | n/r | 44,431 | 1,691,721 |

### Claude Code

**governed (partial: measured up to its last event)**

| Phase | Net min | Share of net time | Tokens in (non-cached) | Cache read | Cache write | Out | Total |
|---|---:|---:|---:|---:|---:|---:|---:|
| Setup / Onboarding | 3.8 | 1 % | 36 | 1,150,858 | 82,344 | 9,115 | 1,242,353 |
| Design / Plan | 58.0 | 12 % | 344 | 23,262,553 | 494,202 | 119,941 | 23,877,040 |
| Implementation | 329.5 | 66 % | 1,046 | 64,819,923 | 2,101,832 | 658,075 | 67,580,876 |
| Verify / Test | 2.0 | 0 % | 8 | 885,077 | 13,934 | 1,023 | 900,042 |
| Review (Critic) | 53.3 | 11 % | 562 | 32,192,860 | 1,763,243 | 253,922 | 34,210,587 |
| Close / Release | 50.2 | 10 % | 280 | 19,581,979 | 828,634 | 56,951 | 20,467,844 |
| **All phases** | **496.8** | 100 % | 2,276 | 141,893,250 | 5,284,189 | 1,099,027 | 148,278,742 |

**native**

| Phase | Net min | Share of net time | Tokens in (non-cached) | Cache read | Cache write | Out | Total |
|---|---:|---:|---:|---:|---:|---:|---:|
| Setup / Onboarding | 0.0 | 0 % | 0 | 0 | 0 | 0 | 0 |
| Design / Plan | 2.4 | 17 % | 6 | 157,454 | 43,819 | 15,818 | 217,097 |
| Implementation | 8.7 | 60 % | 28 | 1,736,303 | 89,043 | 86,301 | 1,911,675 |
| Verify / Test | 3.3 | 23 % | 36 | 2,974,522 | 160,823 | 13,472 | 3,148,853 |
| Review (Critic) | 0.0 | 0 % | 0 | 0 | 0 | 0 | 0 |
| Close / Release | 0.0 | 0 % | 0 | 0 | 0 | 0 | 0 |
| **All phases** | **14.4** | 100 % | 70 | 4,868,279 | 293,685 | 115,591 | 5,277,625 |

### Summary across all runs

| Runner | Mode | Wall clock min | Human wait min | Idle >10 min min | Net min | Total tokens | Net min Setup | Net min Design | Net min Implementation | Net min Verify | Net min Review | Net min Close |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Antigravity | governed | 641.7 | 454.6 | 0.0 | 187.1 | 181,570,870 | 4.5 | 22.6 | 92.9 | 5.2 | 46.7 | 15.2 |
| Antigravity | native | 7.0 | 0.3 | 0.0 | 6.7 | 354,988 | 0.0 | 0.2 | 6.2 | 0.3 | 0.0 | 0.0 |
| Codex | governed | 641.1 | 386.8 | 16.1 | 238.3 | 208,278,995 | 4.9 | 13.4 | 174.9 | 2.4 | 21.0 | 21.7 |
| Codex | native | 22.3 | 1.0 | 0.0 | 21.3 | 1,691,721 | 0.0 | 2.4 | 4.0 | 14.9 | 0.0 | 0.0 |
| Claude Code | governed (partial) | 1630.2 | 1112.2 | 21.1 | 496.8 | 148,278,742 | 3.8 | 58.0 | 329.5 | 2.0 | 53.3 | 50.2 |
| Claude Code | native | 15.3 | 0.8 | 0.0 | 14.4 | 5,277,625 | 0.0 | 2.4 | 8.7 | 3.3 | 0.0 | 0.0 |
<!-- gf-phase-cost:tables:end -->

## Observations

1. Governed runs need far more net working time than native ones on the same task: Antigravity 187.1 vs 6.7 min (28x), Codex 238.3 vs 21.3 min (11x), Claude Code 496.8 (partial) vs 14.4 min (35x). The native runs are short because they write the app in one pass without design review, slices, independent agents or gates; the product scope behind the two sides is therefore not identical.
2. Total tokens differ even more than time: governed 181.6 M (Antigravity), 208.3 M (Codex) and 148.3 M (Claude Code, partial) against native 0.35 M, 1.69 M and 5.28 M, i.e. 511x, 123x and 28x. The multiplier is smallest for Claude Code because its native run already used 5.28 M tokens, 4.87 M of them cache reads.
3. Cache reads dominate every governed run: 94.7 % of all tokens for Antigravity, 97.1 % for Codex and 95.7 % for Claude Code. Non-cached input plus output is 9.6 M (Antigravity), 6.1 M (Codex) and 1.1 M (Claude Code, which reports 5.3 M cache writes separately). Comparing total tokens across runners therefore mostly compares how each runner counts repeated context.
4. Output tokens, the most comparable figure, rise 43x for Antigravity (1.67 M vs 38.5 k), 9.7x for Codex (432 k vs 44.4 k) and 9.5x for Claude Code (1.10 M vs 115.6 k). Antigravity's governed run produced about 1.5x the output of the Claude Code governed run in 38 % of its net time.
5. Implementation is the largest phase everywhere but its share differs strongly: 50 % of net time for Antigravity (92.9 of 187.1 min), 73 % for Codex (174.9 of 238.3) and 66 % for Claude Code (329.5 of 496.8). Review takes 46.7 min (25 %) for Antigravity, 53.3 min (11 %) for Claude Code and only 21.0 min (9 %) for Codex.
6. Design / Plan costs 58.0 min for Claude Code, 22.6 min for Antigravity and 13.4 min for Codex (12 %, 12 % and 6 % of net time). The Claude Code run also needed more human turns: 16 human messages against 8 (Antigravity) and 9 (Codex), among them a bash-availability detour on Windows in the first hours.
7. Waiting on the human is the largest block of wall clock time in the governed runs: 454.6 of 641.7 min (71 %) for Antigravity, 386.8 of 641.1 min (60 %) for Codex and 1112.2 of 1630.2 min (68 %, partial) for Claude Code, mostly the overnight signature gate. Net working time is 29 %, 37 % and 30 % of wall clock.
8. The native runs differ among themselves: Codex needed 21.3 net min, Claude Code 14.4 and Antigravity 6.7. Antigravity's native run made 15 model steps in 7 minutes and ran no test (only a syntax check); Codex and Claude Code spent 14.9 and 3.3 min on verification (test runs, browser checks).
9. The measured governed Verify phase is small (2.0 to 5.2 min) because it only sees test and verify runs in the orchestrating thread; test runs inside Goldfish subagents are counted under Implementation. Together with the fix loops after Critic rounds this makes the Verify and Close numbers weak evidence; no conclusion in this report rests on them.
10. Against the runs' own forensic reports the net times agree within 3 % (Codex, 238.3 vs about 245 min) and 18 % (Antigravity, 187.1 vs 227.1 min), and Antigravity's token totals within 1 to 4 %; see the comparison table in the method section.

## Method

### Definitions (one rule for all runs)

- Net time = active agent time along one merged event timeline of all transcripts of a run (main session, subagents, children), so parallel agents are not summed. Excluded: every wait on the human (from an agent turn end, a question or a prompt for approval to the next human message, or until the main thread acts again) and every gap over 10 minutes with no event. A main-thread call that blocks on the human's signature (`proof-wait`, a plan presented for approval) and the polling that follows it (write_stdin, wait, sleep, schedule, TaskOutput) is human wait until the next real tool call. Tool runs inside an agent turn (tests, builds) count. Wall clock = first to last event of the measured window. A child agent's work does not end a human wait.
- Phase boundaries, governed runs (from the Pipeline's own commands in the main thread; children inherit the phase running when they act): Setup until the PRD / Spec generation (`intake-generate-apply`, `set-feature`, `submit-plan`) starts Design; `approve-plan`, `set-phase implementation` or a Goldfish dispatch (`prepare-dispatch goldfish`, a goldfish agent) starts Implementation; a test, verify or browser-tool call in the main thread starts Verify; a Critic dispatch (`prepare-dispatch critic-round prepare`, `critic-dispatch`, a critic agent), only after Implementation has started, starts Review (design-review rounds stay in Design); a later Goldfish dispatch (fix loop) returns to Implementation; `finish-feature`, `push-prepare` or `approve-push` starts Close and never reverts.
- Phase boundaries, native runs (heuristic): Setup is 0 by definition (no onboarding); Design / Plan is everything before the first source write; Implementation starts with the first source write (native write or edit tool, or a shell write such as `cat > file`, `apply_patch`, a python heredoc, `sed -i`; documentation, spec and scratch writes do not count); Verify starts with the first test run, syntax check or browser-automation tool call after that; Close is the last `git commit / tag / push` call, which no native run made, so native Close is 0 by construction.
- Weaknesses of the native heuristic: a command text that merely contains test code can look like a test run (Codex native: the write of the first test file starts Verify); quick fix-and-check loops after the first check are all Verify; thinking time before the first write is Design even when it is planning of the implementation; a human question during the run ends the wait but is not a phase of its own.
- Weaknesses of the governed rules: Verify sees only main-thread test runs (Goldfish test runs stay in Implementation); a permission prompt shorter than 10 minutes cannot be told from work and counts as net time; Close is bounded by the end of the measured window and includes everything after `finish-feature` that is not a recognised wait (push approval steps, retries); an agent that ends its turn while only a runner background job runs (not a recorded child event) is counted as waiting.
- Tokens per phase: input (non-cached), cache read, cache write, output, total, summed over main, subagent and child transcripts in the phase running at the event. Claude Code: `message.usage`, de-duplicated by message id (largest value per field). Codex: delta of the cumulative `total_token_usage` per `token_count` event; Codex `input_tokens` include the cached part, so the cached part is subtracted from input; reasoning output is assumed to be part of `output_tokens` and is not added again (not verified). Antigravity: `input_tokens`, `cache_read_tokens` and `output_tokens` of each planner response (its `input_tokens` are non-cached: over all steps they are smaller than the cache reads). Codex and Antigravity report no cache write: shown as n/r and counted as 0 in the totals (a gap, not a measurement). Antigravity timestamps have 1 s resolution.

### Window rules and exact commands

All commands run from the repository root; each writes its run into `raw.json` with `--merge`, and `--render report.md` rewrites the table block of this file.

- Antigravity governed: `gf-phase-cost.mjs antigravity <project> --until 2026-12-02T06:46:47Z`; Codex governed: `gf-phase-cost.mjs codex <project> --until 2026-12-02T06:46:06Z`. Both windows end before the final debrief message of the session (a post-run analysis request).
- Antigravity native: `--until 2026-11-03T20:09:37Z`; Codex native: `--until 2026-11-03T20:17:14Z`; Claude Code native: `--from 2026-11-03T19:44:10Z --to 2026-11-04T00:00:00Z --until 2026-11-03T20:05:59Z`. Each native window ends before the human's post-run request (save the transcripts, add a note); the Claude Code native folder also holds an 8-second false start with a different pasted prompt and an unrelated session of 2026-12-01, both excluded by the window.
- Claude Code governed: `gf-phase-cost.mjs claude <project> --partial` (measured up to its last event, 2026-12-02T22:57Z; the run was still going). Re-run without `--partial` once it has finished.
- The native runs date from 2026-11-03, the governed runs from 2026-12-01: four weeks and different Pipeline and model versions lie between the two sides, so the differences mix governance with version drift.

### Sources (read-only)

- Antigravity governed: main brain `d757c9ee-eb08-404a-8ec4-361ae259ecbf` plus 25 child brains (native subagents: readiness reviewers, Goldfish, Critics), each `~/.gemini/antigravity-cli/brain/<id>/.system_generated/logs/transcript_full.jsonl`; children are found by the parent brain id in their first system message (`sender=<id>` or the worktree path). Antigravity native: brain `e3667a51-5233-41c3-82e7-53b4800fcbc3`, the same file name pattern. A brain counts as a run's main brain only when its first step is the human request and the run's project folder is at least 80 % of the project paths it names (analysis sessions that name many runs are excluded).
- Codex governed: 40 rollouts `~/.codex/sessions/2026/12/01/rollout-*.jsonl` and `.../2026/12/02/rollout-*.jsonl` whose session cwd is the governed project folder: two top-level sessions (main `01a23338-4700-79b2-a62d-919ae56923eb`, a short earlier session `01a23335-2e88-7c32-8713-994b541c214c`), 22 `thread_spawn` children and 16 `guardian` (approval reviewer) sessions; only top-level sessions carry human messages. Codex native: `rollout-2026-11-03T20-45-29-01a1a2f1-f980-7412-8613-45bc917a2864.jsonl` plus its guardian session `...-fa27-7c43-853c-c0f4ed2d073d.jsonl`, both under `~/.codex/sessions/2026/11/03/`.
- Claude Code governed: the Windows profile's `.claude/projects/<project-dir>/ca998e60-d9b4-4a78-b898-fed02bbceb90.jsonl` (read through `/mnt/c/Users/<user>/`) plus 32 files `<session>/subagents/agent-*.jsonl`. Claude Code native: `/mnt/c/Users/<user>/.claude/projects/<project-dir>/443316ba-a943-496a-82cf-be3dce826b96.jsonl` (the other two files of that folder are excluded as above). `<project-dir>` is the project path with every non-alphanumeric character replaced by a dash (drive letter, two dashes, then the rest of the path).
- The complete per-file source lists, sanitised (`<user>`, `<project>`, `<project-dir>`), are in `raw.json` under `runs[].sources`.
- The native folders are the native runs the two forensic reports compare against: the reports name the same sister folders; Codex rollouts are matched by the session cwd and the Antigravity brain by the dominant project path.

### Plausibility check against the runs' own forensic reports

| Run | Figure | This report | Forensic report | Difference |
|---|---|---|---|---|
| Antigravity governed | net time | 187.1 min | 227.1 min (3 h 47 min, working time without PO and signature waits) | -18 % |
| Antigravity governed | setup / design / close | 4.5 / 22.6 / 15.2 min | 3.8 / 24.6 / 12.1 min | +18 % / -8 % / +26 % |
| Antigravity governed | implementation + verify + review | 144.8 min | 186.7 min (their phases 3 to 5) | -22 % |
| Antigravity governed | tokens cache read / input / output | 172.0 M / 7.96 M / 1.67 M | 173.6 M / 8.33 M / 1.69 M | -1 % / -4 % / -1 % |
| Antigravity native | net time, non-cache tokens | 6.7 min, 0.11 M (input + output) | 15 to 25 min and 0.3 to 0.6 M, an estimate from lines of code (the report states the native run was not evidenced) | below the estimate by more than 30 %: this report measures the transcript, the estimate does not |
| Codex governed | net time | 238.3 min | about 245 min (4 h 05 min, main sessions) | -3 % |
| Codex governed | setup / design | 4.9 / 13.4 min | 4.3 / 16.8 min | +13 % / -20 % |
| Codex governed | close | 21.7 min | about 10 min (6 min close plus 4 min push, after deducting four 570 s signature windows) | +117 %: not isolated; this report starts Close at the first `finish-feature` call and counts everything after it that is not a recognised wait, the forensic report counts only the cleaned final phases |
| Codex governed | tokens | 208.3 M total, 202.2 M cache read | 146.3 M cumulative input (an early snapshot of two sessions) | +42 %: this report includes the 38 child rollouts and the later part of the run |
| Codex native | cache read / non-cache / output | 1.50 M / 0.14 M / 44.4 k | 1.66 M / 0.12 M / 46.7 k | -9 % / +22 % / -5 % (this window ends before the last request and includes the guardian session) |

The Antigravity net time is lower than the forensic report because this rule treats the gap after a main-thread turn end as waiting until the main thread acts again, while the forensic report counts waiting for Critic and Goldfish children inside the turn; the cause was not isolated further.

### Gaps and partial data

- Claude Code governed is partial (still running); its Close figure includes work after `finish-feature` up to the last event.
- Codex and Antigravity report no cache writes; per-phase cache write is n/r for these runners.
- Per-phase Verify and Close numbers carry the weaknesses listed above and are not used for any observation.
- Phase boundaries of Codex governed runs are found inside the text of its JavaScript `exec` calls (first 2500 characters per call), so a command that appears only later in a long call is not seen.
- No shell read outside the repository root was used; all transcripts were read by the analyser script itself.
