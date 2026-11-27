# Net working time per runner and phase, greenfield runs of 2026-11-27 (input to C68)

Same course on three runners: Claude Code and Codex on WSL, Antigravity on
Windows; signature mode, installed C67C. Measured read-only from the raw
transcripts of each main session and all its subagents with
`scripts/runner-phase-timing.mjs` (method in its header). The phase
boundaries were set by hand from the transcript markers (design approval
proof, first Goldfish dispatch, last Critic round result, close, push);
they are the same events on every runner. All times in minutes.

**Active** is the main session's time without PO wait and without signature
wait. The main session's wait for its own subagents stays in it: that is
wall-clock time the run really spends. Subagent minutes run in parallel and
are listed separately; adding them to the main time would count the same
minutes twice.

## Table

| Phase | Claude gross | Claude active | Codex gross | Codex active | Antigravity gross | Antigravity active |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 Onboarding | 7.4 | 2.1 | 18.7 | 3.8 | 24.1 | 9.6 |
| 2 Design to approval | 41.8 | 41.7 | 19.9 | 14.6 | 48.5 | 45.8 |
| 3 Implementation | 124.5 | 123.1 | 64.2 | 64.2 | 58.7 | 58.6 |
| 4 Verify, Critic, correction | 99.8 | 96.8 | 78.3 | 55.7 | 59.8 | 59.8 |
| 5 Acceptance, close | 28.5 | 5.7 | 13.4 | 6.4 | 127.8 | 63.8 |
| 6 Push | 2.9 | 1.1 | 12.7 | 5.3 | 37.6 | 6.0 |
| **Total** | **304.9** | **270.5** | **207.2** | **150.1** | **356.5** | **243.5** |

| Per run | Claude | Codex | Antigravity |
| --- | ---: | ---: | ---: |
| PO wait (between turns, questions) | 10.0 | 54.2 | 42.4 |
| Signature wait (open proof-wait) | 22.8 | 0.0 (*) | 70.6 |
| PO messages in the chat | 5 | 10 | 11 |
| Main session tool calls | 569 | 383 | 643 |
| Main session refusals (guard or non-zero exit) | 59 | 22 | 51 |
| Refusal loop, main (refused step + model time until the next success) | 10.4 | 3.0 | 14.4 |
| Subagents: count / active minutes / tool calls | 25 / 298.8 / 1306 | 15 / 111.7 / 475 | 18 / 134.1 / 746 |
| Subagent refusals, all / of them failing test runs (RED or intermediate) | 64 / 28 | 24 / 0 | 70 / 15 |
| Refusal loop, subagents (test runs left out) | 3.1 | 4.0 | 10.5 |
| **Direct refusal cost, main + subagents (lower bound)** | **13.5** | **7.0** | **24.9** |
| Native run, net (from each run's own report) | 92 | 18.8 | 19.45 |
| **Factor active / native** | **2.9x** | **8.0x** | **12.5x** |
| Factor gross / native | 3.3x | 11.0x | 18.3x |

(*) On Codex the PO handed each proof back in the chat, so the signature wait
shows up as PO wait. 247 Codex approval-review requests (guardian sessions)
took another 11.1 minutes inside the main session's tool calls.

The PO's estimate of about 15x holds for Antigravity (12.5x active, 18x
gross). Codex is at 8x. The Claude factor is low only because its native run
was slow: 92 minutes against about 19 on the other two, with a
four-browser Playwright suite. In absolute terms the pipeline runs took 150
to 270 active minutes against about 19 to 92 native.

The three runs agree with their own reports: Claude 4 h 30 (here 4 h 31),
Antigravity 239 minutes (here 244), Codex "about 2 h 15, partial
reconstruction" (here 2 h 30, now full).

## What each phase costs

1. **Onboarding (2 to 10 active, 7 to 24 gross).** Cheap on Claude. On Codex
   and Antigravity a runner restart is mandatory, and on Windows the
   `apply-portable-seed` DACL error needed a manual `icacls` from the PO.
   Antigravity: 6 PO turns, 14.5 minutes PO wait.
2. **Design to approval (15 to 46).** The model writes the PRD, Spec and ADRs:
   Claude 26 minutes of pure model time in this phase, with large single
   answers of 34k and 30k output. A readiness review round runs on top.
   Antigravity loses 5.2 minutes in refusal loops: `GUARD-DEVPLAN-SHELL`, the
   push threat model blocked by `GUARD-EL01-STAGE0-EXCEEDED`, and Windows
   POSIX examples. Codex had 10 refusals (`GUARD-DEVPLAN-SHELL` x5,
   `GUARD-EL01-STAGE0-EXCEEDED` x2) but kept the phase short.
3. **Implementation (59 to 123).** The main session mostly waits for
   Goldfish: Claude 95 of 123 minutes, Codex 45 of 64. Three costs come on
   top of the product work:
   - **Serial critical path.** Shared-file slices ran one after the other
     (Claude shell 1 and 2, 53 minutes). On Antigravity five workers started
     staggered over 6.5 minutes because `prepare-dispatch` holds the ruleset
     lock (`DBG-RULESET-LOCK-HELD`).
   - **Landing parallel slices.** Claude hit `AGY-HOST-COMMIT-PATH-MISMATCH`
     5x plus `GHCR-OTHER-GOLDFISH-RUNNING`, and four slices waited up to 20
     minutes for manual recovery. Codex hit `GIT-03-DISPATCH-MISSING` and
     the same path mismatch in a shared checkout, plus
     `GUARD-ORCHESTRATOR-BUSY-POLL` 6x.
   - **Dispatch preparation by trial and error** (Antigravity):
     `PREP-ARGUMENT`, `DBG-PACKAGE-KEY-UNKNOWN`, `DBG-PACKAGE-PATH-MISSING`.
4. **Verify, Critic, correction (56 to 97).** Again dominated by subagent
   time: Claude 69 minutes of Critic and correction Goldfish, Codex 39.
   Every Critic round pulls in a correction slice and a delta round. The
   delta round is the most refusal-dense step of all three runs: Claude had
   six refusals in a row plus a hand-made clean worktree, and Antigravity
   hit `FPR-DELTA-INPUT-SHAPE`, `RE-DELTA-BINDINGS-INVALID` and
   `FPR-DELTA-INVARIANT-UNKNOWN`. Claude also lost about 6 minutes plus a
   major Critic finding to a mid-Verify guard override, because the
   generated boundary policy contradicted the Spec.
5. **Acceptance and close (6 to 64 active).** Short on Claude and Codex. On
   Antigravity it is the most expensive phase (63.8 active, 127.8 gross).
   gitleaks found a false positive only in `finish-feature`
   (`ONESHOT-VERIFY-RED`), which forced a ninth Goldfish slice and a third
   Critic round. That round came back as `caller-authored-fallback` (a
   mistyped parent id). The separate acknowledgement signature then
   expired (`CRITICAL-ACTION-PROOF-EXPIRED`) and had to be signed twice.
   Node scripts alone took 21 active minutes (Verify, security, close).
6. **Push (1 to 6 active).** Cheap where the push was prepared. On Codex the
   push needed a new remote calibration, a threat-model addendum and a
   re-bound Verify and security run. The actor name was asked again.

## Refusals and documentation gaps

The direct cost of a refused step is measured as the refused attempt plus
the model time up to the next successful tool result. In the main session
and the subagents together it is 7 to 25 minutes per run. That is a lower
bound: a workaround made of further successful tool calls (a different
command, a hand-built file, a recovery script) is not counted as loop.
Subagent minutes add to the run time only where they sit on the critical
path. The larger cost is the detour a refusal opens:

| Detour | Runner | Cost (measured or from the run's own report) |
| --- | --- | --- |
| gitleaks false positive found only at close → slice 9, Critic round 3, fallback signature, expired proof | Antigravity | about 35 minutes of work, more than 40 minutes PO wait |
| Parallel Goldfish landing by hand | Claude, Codex | up to 20 minutes per wave |
| Critic delta round (six refusals, clean worktree) | Claude, Antigravity | about 5 minutes of refusals plus the extra worktree |
| Boundary policy contradicting the Spec → override signature mid-Verify | Claude | 6 minutes plus one major Critic finding |
| Separate Critic acknowledgement signature, actor name asked again, proof pasted back | Codex, Antigravity | Codex 22.5 minutes PO wait in phase 4; Antigravity two terminal steps |
| Windows DACL failure + mandatory restart | Antigravity | 14.5 minutes PO wait, 6 PO turns |

Documentation gaps do not show up as reading time: doc lookups are 1 to 2
minutes per run. They show up as schema guessing: wrong arguments and
package keys, a hand-built delta JSON, POSIX examples on Windows, the
closed shell grammar met by every subagent (`GUARD-READ-COMMAND-UNSUPPORTED`
and `GUARD-PARSE-UNSUPPORTED` 4 to 20 times per run in the subagents). Each
one is a refused step, a retry and one more model turn over the long
context. On Antigravity pure pipeline administration (pot c, every
administrative turn of the main session, not only the retries) carries
70.5 % of the cache-read tokens, so each extra turn there is expensive.

## What would cut the most time

In order of measured weight:

1. Find the security false positives in slice Verify, before Critic round 1.
2. Make parallel slices land on their own: one worktree per slice, or a
   landing queue that allows several running Goldfish.
3. Drive the Critic delta round with one command.
4. Batch the dispatch preparation, with no ruleset lock across the batch.
5. Print every skeleton with a `--print-template` option.
6. Move the human acts at the end into one flow with two signatures (see
   the signature tile of 2026-11-27).
7. Run the boundary-policy preview before plan approval.
8. Bundle the Windows onboarding into one PO step.

The fixed share (onboarding, design package, close, push) is 30 active
minutes on Codex and 51 on Claude. On Antigravity it is 125, because its
close carried the gitleaks rework. The rest grows with the slices and Critic
rounds.

Not proven here: on Claude, about 4 minutes of override and addendum
waiting in phase 4 may sit in active time, because those waits fell between
turns without a proof-wait; the total still matches the run's own report
within 3 minutes. The per-phase category split is an attribution to the
step that ends a gap, so a long `write_file` on Antigravity counts the
model generation of that file as edit-write. The native baselines are each
run's own numbers; the native tasks were not identical (three difficulty
levels there, two here).

## Follow-up: the fastest runner per phase as the benchmark

Active minutes. Gap = the slower runner minus the benchmark.

| Phase | Benchmark | Claude gap | Codex gap | Antigravity gap | Main cause of the gap |
| --- | --- | ---: | ---: | ---: | --- |
| 1 Onboarding | Claude 2.1 | 0 | 1.7 | 7.5 | Windows DACL repair, mandatory restart |
| 2 Design | Codex 14.6 | 27.1 | 0 | 31.2 | Claude: 25.9 min model time writing large design documents (Codex 10.6); Antigravity: edits, `GUARD-DEVPLAN-SHELL`, stage-0 bound |
| 3 Implementation | Antigravity 58.6 | 64.5 | 5.6 | 0 | Claude: serial critical path (below) |
| 4 Verify, Critic | Codex 55.7 | 41.1 | 0 | 4.1 | Claude: 69 min Critic and correction subagents, delta-round refusals |
| 5 Close | Claude 5.7 | 0 | 0.7 | 58.1 | gitleaks false positive found only at close |
| 6 Push | Claude 1.1 | 0 | 4.2 | 4.9 | remote calibration at push time |

Benchmark sum: 137.8 active minutes, against 150.1 to 270.5 measured.

**Why Claude's implementation took 123 minutes.** Its subagent timeline in
phase 3, read from the subagent transcripts, shows four stages one after
the other:

1. A parallel wave of seven slices; the longest took 19.6 minutes.
2. A slice of 24.7 minutes.
3. A slice of 34.3 minutes.
4. A slice of 19.6 minutes.

Stages 2 to 4 shared files with earlier slices, so each one started only
after the previous slice had landed. About 99 of the 123 minutes are this
critical path, and each landing gap between stages took 3 to 5 minutes.

Test time is not the cause: the longest slice spent 6.5 of its 34.3
minutes in test runs. The cause is the slice plan:

- **Slice count:** Claude cut 13 slices; Codex cut 5 and Antigravity 7.
- **Size of the serial slices:** the three serial slices were the largest,
  with 251 to 277 tool calls each. A Codex subagent averages 55.
- **Waves:** Codex ran its slices in about one wave, and its main session
  waited 44.5 minutes.

C68 changes the landing (D5) but not the slice plan. Two rules for C69
would close the gap:

- **Slice planning:** slices that share a file become one slice, and the
  plan's serial depth is shown and capped before dispatch.
- **Design:** each design document gets a size budget.
