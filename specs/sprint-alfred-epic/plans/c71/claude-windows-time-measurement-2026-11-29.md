# Where the ten hours went: Claude Code on Windows (measured 2026-11-29)

Measured with `scripts/transcript-cost-profile.mjs` on the copied session of the Claude Code Windows greenfield run (main session plus 47 subagent transcripts; the copy stays in `scratch/`, it holds private paths). Baseline: the same tool on this Linux (WSL) Elephant session of 2026-11-26 to 2026-11-29 (same plugin hooks, heavier repository). Triage of the report itself: [claude-windows-greenfield-070-12-triage-2026-11-29.md](claude-windows-greenfield-070-12-triage-2026-11-29.md).

## 1. The enforcement layer is about ten times slower per call on Windows

Median wall time of one tool call, from the tool request to its result (hooks plus execution):

| Tool call | Windows main | Windows Goldfish | Linux main | Linux Goldfish | Factor |
|---|---|---|---|---|---|
| Read | 1.0 s | 1.3 s | 0.4 s | 0.4 s | ×3 |
| Edit | 16.4 s | 19.8 s | 1.4 s | 1.4-1.5 s | ×12-13 |
| Write | 3.0 s | 11.1 s | 1.1 s | 0.8-0.9 s | ×3-12 |
| Bash: Pipeline script | 26.4 s | - | 2.5 s | 1.0 s | ×10 |
| Bash: git | 10.9 s | - | 2.2 s | 1.3 s | ×5 |
| Bash: test run | 24.3 s | 19.7 s | 5.1 s | 2.3-3.9 s | ×5-8 |

An Edit or Write starts nine `node` hook processes (`hooks/hooks.json`: dispatch budget, worktree isolation, lifecycle ready, gate strength, test path, devplan, onboarding consent lock, EL-01 tripwire, handover size); a Read starts three, a Bash call six. Process start and the git calls inside the guards are slow on Windows.

Estimated excess over the Linux medians in this run: Goldfish edits 174 × 18 s ≈ 53 min, Goldfish writes 81 × 10 s ≈ 13 min, Goldfish test runs 87 × 17 s ≈ 25 min, main Pipeline scripts 252 × 24 s ≈ 100 min, main git 145 × 9 s ≈ 21 min, main edits 62 × 15 s ≈ 15 min: **about 3.8 hours** of the run are Windows execution overhead, mostly in the enforcement layer. Not yet measured: the cost per hook (needs a per-hook timing on the Windows machine).

## 2. The Critic ran on Opus at effort max because the Pipeline routed it there

| Fact | Evidence |
|---|---|
| All ten Critic children ran `claude-opus-5-5` at effort `max` | subagent `meta.json` (`model: opus`) and the first assistant line (`effort: max`) |
| The Pipeline told the agent to: `critic-dispatch-preflight.mjs` printed "The Critic route is Opus …" and the rationale line "the registered Critic route duty.critic_high_risk requests opus at effort max" | main session lines 3812 and 3919; the agent then ran `prepare-dispatch.mjs critic-fill --fill MODEL_ID=opus --fill EFFORT=max` (line 3907) |
| Cause in code: `scripts/critic-dispatch-preflight.mjs:666` maps trigger T1 or T2 to `critic_high_risk`; the run's trigger was T1 (an A/G/S diff: the app has a PIN) | main session lines 6543, 7654 |
| On Claude even the normal duty is Opus: `config/runner-profiles-v3.json` `critic_normal.claude = opus / medium`, `critic_high_risk.claude = opus / max` (Codex: `gpt-6-sol` medium / max; Antigravity: unavailable) | config lines 341-404 |
| The agent definition pins `effort: max` itself (`agents/critic.md`), so a Claude Critic gets max whatever the route says | `agents/critic.md` frontmatter |
| This contradicts the review protocol: T1 and T2 use "the review-tier model (Sonnet route); the higher-capability model ONLY for a genuinely critical architecture or security change", T2 "never for risk class alone" | `harness/review-protocol.md` §2.1 |

Cost: 10 children, 205 min summed wall time (about 75 min on the critical path: 27, 26 and 22 min for the three rounds), 107 min of measured model time, 909k output tokens (46 % of the run's output). Tool time was small (43 min); the Critics did not drive a browser (4 browser calls in total), they read diffs, files and git.

## 3. The correction rounds were delta-scoped

Round 1 reviewed the whole implementation range `6337333..13405c6`, split into six groups because the range was over the one-Critic file bound. Round 2 (`13405c6..7a076a2`) and round 3 (`7a076a2..c584615`) reviewed only the correction ranges: the Critic of round 2 group 1 ran `git diff 13405c6 7a076a2 -- app/` and `-- tests/`, read the six changed files and the spec, and ran the four affected test files. The delta rule held; the round cost comes from model and effort, not from scope.

## PO decisions (tiles, 2026-11-29)

| Tile | Decision |
|---|---|
| Critic route on Claude | The normal Critic runs **Sonnet at effort high** (the review protocol's Sonnet route for T1 to T4). A separate agent role `critic-high-risk` (Opus, max) carries the high-risk duty, as the Codex route already has its own high-risk role. T1 or T2 alone no longer selects Opus; `agents/critic.md` no longer pins `effort: max`. |
| Who selects the high-risk Critic | **Only the signed spec.** The high-risk Critic runs only for a batch whose PO-signed spec declares a critical security or architecture zone (for example payments, multi-user authentication, cryptography); its correction rounds run as delta reviews on the normal route. The agent never selects it on its own. |
| Windows enforcement layer | Measure first, on this PC under Windows (PO offer 2026-11-29); then decide the single-process hook dispatcher. |
| Windows DACL checks (PO direction 2026-11-29) | Suspected main cost: `lib/windows-private-state.mjs` starts one `powershell.exe` per native DACL observation, and its memo is process-local, so every hook process pays again. Direction: a **verdict receipt** (a lock-file-like record) that confirms the checked owner/DACL facts once and is honoured for **at most 4 hours**, bound to each object's identity (path, file id, ctime) so that any ACL change invalidates it at once; the receipt lives in the guarded private tree. To check first with the hook bench: the DACL probes per hook, the PowerShell start cost, and whether an NTFS ACL change moves ctime. A security-decision change: ADR addendum and register entry before code. |

## Hook bench, first Windows run (2026-11-29, fresh clone on NTFS, not enrolled)

Every PreToolUse hook fed a sample call, 5 runs each, Windows node against the same hooks under Linux node in this repository:

| Tool | Windows sum of hook medians | Linux sum | Slowest Windows hook |
|---|---|---|---|
| Read | 2.1 s | 1.0 s | lifecycle-ready 0.9 s |
| Grep (refused, exit 2) | 5.7 s | 1.1 s | lifecycle-ready **4.5 s** on the refusal path |
| Edit / Write | 5.9 s | 2.4-2.6 s | lifecycle-ready 1.6 s; the other eight 0.4-0.7 s each |
| Bash | 3.1 s | 1.5 s | lifecycle-ready 0.9 s |

Node itself starts in 26 ms and `git status` takes 72 ms, so each hook spends about 0.5 s loading its module graph from NTFS before doing anything. A refusal costs about 4 s more on Windows. The clone was not enrolled, so the hooks left before the enforcement path; this run does not yet show the DACL probes of an enrolled project (the 16-20 s per Edit of the greenfield run). Next: the same bench against an enrolled Windows test project with the installed plugin.

## 4. Other measured points

| Point | Measurement |
|---|---|
| Browser verifier | 5 runs, 43 calls, 9.9 min in total: not a time driver |
| The main agent drove the browser itself | 21 browser Bash calls and 12 `claude-in-chrome` calls in the main session |
| E2E Goldfish (deep, high) | 48 min, of which 41.6 min tool time; 17 test runs with a median of 90 s |
| Critic round 1 re-dispatch | five round-1 group dispatches were issued a second time (main lines 4218-4231); only six round-1 children exist, so the repeats were refused before they ran |
| Refusals | main 137, Goldfish 61, Critic 38, browser verifier 15 |

## 5. Hook bench, enrolled Windows test project (2026-11-29)

Windows node 26, enrolled test project, plugin from the C70 clone, 5 runs:
- node start 24 ms, git status 36 ms, PowerShell start 156 ms, PowerShell Get-Acl 230 ms, icacls 15 ms.
- ctime probe: an ACL grant and an ACL removal both move the file's ctime; mtime and file id stay. A verdict receipt keyed by (path, file id, ctime) sees every DACL change at once.
- Edit/Write: nine hooks, sum of medians 5.5-5.6 s serial (Linux 2.6 s); one native DACL observation per call (guard-lifecycle-ready, about 350 ms). Read 2.0 s, Bash 3.3 s, Grep refused 2.7 s.
- So DACL probing is about 6 % of an Edit's hook work; the rest is nine node processes loading their module graphs (0.4-0.7 s each, lifecycle-ready 1.2 s).

## 6. Hook durations recorded in the Windows run

Claude Code attachment entries; only hooks with output are recorded.

| hook | event | n | median | p90 | max |
|---|---|---|---|---|---|
| guard-dispatch.mjs | PreToolUse Agent (main) | 45 | 38.0 s | 71.0 s | 124.3 s |
| native-goldfish-host.mjs | SubagentStop (host commit) | 42 | 27.6 s | 89.6 s | 170.7 s |
| native-goldfish-host.mjs | PostToolUse Agent (main) | 27 | 11.6 s | 20.0 s | 25.9 s |
| post-compact-reground.mjs | SessionStart compact | 9 | 10.1 s | 10.3 s | 10.3 s |
| guard-lifecycle-ready.mjs | PreToolUse Bash (main) | 2 | 79.0 s | | |
| stop-suggest + publication-readback | Stop | 62 | 0.7 + 0.6 s | | |

Goldfish Edit tool spans by hour of the run: 10-28 s median (Read 1-2 s). The bench's serial 5.5 s for an isolated Edit, run as nine parallel processes while other Goldfish run tests, fits 10-28 s.

## 7. Phase cuts built in C71 (Linux counts; spawns cost several times more on Windows)

| Cut | Slice | Before | After |
|---|---|---|---|
| Liveness checks of the dispatch guard | C71-I, C71-I2 | two blocking Node processes in a row | one Node process |
| Repository inspections per guard run | C71-I2 | 42 | 3 |
| Item queue preparations per guard run | C71-I, C71-I2 | three (one wasted, one repeated inside the native preparation, 54 git) | one |
| Guard spawns per Agent call | C71-I, C71-I2 | 223 (218 after C71-I) | 69 |
| Repository inspections per unmarked stop | C71-I2 | 2 | 1 |
| Git calls for a three-path host commit | C71-I | 17 | 13 |

Not yet measured on Windows; the committing stop's 39 inspections were not re-counted. Still open from ADR-0127: one dispatcher per matcher (Decision 2) and the verdict receipt bound to file id and ctime (Decision 3); `.git/HEAD` and the branch ref are read 395 times per guard run by the library's own ref resolution.
