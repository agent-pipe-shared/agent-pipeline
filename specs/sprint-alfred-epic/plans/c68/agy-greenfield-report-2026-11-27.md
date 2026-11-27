# Antigravity greenfield analysis of 2026-11-27 (input to C68)

PO-supplied analysis of an Antigravity greenfield run on Windows (signature
mode, installed C67C, model `gemini-4-neon-high`). The run's own Elephant
wrote it after close and push with the `transcript-forensics.md` method. The
report stays in the consumer repository.

Strengths it measured:
- Readiness round 1 found a mathematical design blocker before the first
  line of product code: the specified ring matrix had determinant 0 mod 5,
  so only 25 of 125 states were reachable.
- The four-way split Critic found 5 real defects behind 52 green unit tests.
- The main session wrote 0 product lines.
- Five Goldfish ran in parallel (2.9x speed-up), and four Critic shards ran
  in parallel (3.4x).
- The audit bundle verified with 0 findings.
- All 8 guard probes were refused.
- The open browser check was recorded instead of being reported green.

Cost against the native run: 239 active minutes against 19.45 (12.3x), about
$39 against $2.24, and 48 refusals in the main session. Measured here
(`runner-timing-2026-11-27.md`): 243.5 active, 51 main and 70 subagent
refusals, 14.4 minutes in direct refusal loops.

Cross-references: `R` rows are in `claude-greenfield-report-2026-11-27.md`,
`X` rows in `codex-greenfield-report-2026-11-27.md`.

| # | Prio | Finding (report wording, condensed) | Check here | Status |
| --- | --- | --- | --- | --- |
| A1 | P0 | CLI schema guessing: `PREP-ARGUMENT` x2, `DBG-PACKAGE-KEY-UNKNOWN`, `DBG-PACKAGE-PATH-MISSING`, `DBG-MODULE-SLICE-ID`, `DISPATCH-MISSING`. Proposal: every `prepare-dispatch` subcommand prints its JSON skeleton with `--print-template`. | measured: 14 refusals in the implementation phase (`PREP-ARGUMENT`, `DBG-*`, 8x `GUARD-READ-COMMAND-UNSUPPORTED`) | confirmed |
| A2 | P0 | Critic delta input built by hand: `FPR-DELTA-INPUT-SHAPE`, `RE-DELTA-BINDINGS-INVALID`, `FPR-DELTA-INVARIANT-UNKNOWN`. Proposal: one driver that generates the delta request, `changedBehaviorClaims` and `pathInvariantMap` from `git diff` plus the Spec. | same root as R3 (Claude, six refusals in a row): 2 of 3 runners | confirmed, merged into the R3 driver |
| A3 | P0 | Parallel preparation: a parallel `prepare-dispatch` hit `DBG-RULESET-LOCK-HELD`, so the five wave-2 workers started staggered over 6.5 minutes, and the host commits were then landed one by one. Proposal: a batch mode (`prepare-dispatch goldfish --packages a.json b.json ...`), or a queue/retry on the lock. | measured: `SDC-LOCK-HELD` in the design phase too; R2/X5 is the landing side | confirmed |
| A4 | P0 | Windows onboarding: `apply-portable-seed` failed (`windows-authority-unavailable`, DACL hardening `InvalidOperationException`) on a non-profile drive. The PO ran `icacls` by hand, then restarted VS Code (`runner-restart-required`): 6 PO turns. Proposal: the read-only preflight checks the inherited ACLs and prints the `icacls` command together with consent and restart in one bundled PO step. | measured: phase 1 had 6 PO messages, 14.5 minutes PO wait and 9.6 active; related to the `project` ACL tile of `agy-windows-consumer-findings-2026-11-27.md` (finding 2) | confirmed |
| A5 | P0 | The browser check is blocked by the Pipeline's own dispatch guard: the Antigravity `browser` subagent got `DISPATCH-WRITE-CARRIER-REQUIRED`, although the Spec and `happy-path.md` ask the agent to open the product itself. The native run did a headless Chromium end-to-end test. Proposal: a write-free `browser-verifier` role. | measured: `DISPATCH-WRITE-CARRIER-REQUIRED` in phase 4; a new role is a foundational decision (EL-04) | confirmed; PO tile |
| A6 | P0 | Observation boundary: `node -e`, `>` and `cat .env` are refused, but `write_file scratch/*.mjs` plus `node scratch/<file>.mjs` runs without an OS sandbox and reads outside the repository (`happy-path.md:182` says so). Proposal: for `stakes: critical`, a real OS sandbox or Node `--permission` (`--allow-fs-read=<repo> --allow-fs-write=<repo>/scratch`). | same gap as R1/R8; the R1 tile decided a commit-hook diff check | plausible; PO tile on the critical-stakes part |
| A7 | P1 | The Critic round 3 child mistyped its parent id, so finalize recorded `caller-authored-fallback` and the close asked for the separate acknowledgement signature (`CLOSE-CRITIC-CALLER-AUTHORED`). Its one-hour window expired 3 minutes before signing (`CRITICAL-ACTION-PROOF-EXPIRED`): 2 terminal steps and more than 40 minutes. Proposal: inject the parent id from the host (or accept a reserved `"parent"` alias); after an expired proof, clear stale scratch mirrors before the next `proof-wait`. | traced in `third-signature-at-close-2026-11-27.md` (cause 2) | confirmed; signature tile 2026-11-27 |
| A8 | P1 | `usage-ledger.mjs` on Antigravity: (a) `signatureWaitMs` 0 although 11 background `proof-wait` calls waited 77 minutes (the background-task completion event is not paired), (b) "the transcript records no model" although every `PLANNER_RESPONSE` carries `model`. | the pairing the timing tool needed (`task id` ↔ `Task id "..." finished`) is the same; Claude R9 is the opposite error (overcount) | confirmed (a) by the measurement here |
| A9 | P1 | gitleaks false positive only at the close gate: `chapter.secret.stage1Hint` matched `generic-api-key` in `finish-feature` (`ONESHOT-VERIFY-RED`). Cost: a ninth Goldfish slice, a third Critic round and the later fallback signature, about 35 minutes. Proposal: gitleaks as a fast slice-Verify or pre-commit check before Critic round 1. | Claude R11 had 4 gitleaks hits on constants too; a "secret" word in a game is the common trigger: 2 of 3 runners | confirmed |
| A10 | P1 | `project/push-threat-model.md` blocked by `GUARD-EL01-STAGE0-EXCEEDED`, so the file stayed a template (`template-unchanged` at `push-init`). Proposal: exempt it from EL01 or fill it through `pipeline-state.mjs`. | same as R6; Codex needed a threat-model addendum at push (X11): all 3 runners | confirmed |
| A11 | P2 | Contradictory guard footer: `cat .env` says "a read needs no human override and none is offered", then appends a "Human override available" block; the same for `GG-17` (`--no-verify`). Proposal: drop the footer when a rule declares `override: none`. | not traced yet | plausible |
| A12 | P2 | POSIX examples on Windows: `rg` not on PATH, `grep`, the `ls -1` alias, and `& "node"` refused with `GUARD-PARSE-UNSUPPORTED`. Proposal: Windows templates propose only platform-neutral `node` calls or explicit PowerShell. | measured: 3 plain `error` results plus `GUARD-PARSE-UNSUPPORTED` in onboarding | confirmed |
| A13 | P2 | `architecture-fitness.mjs --check` exits 1 on a greenfield project although classes 1 to 8 pass with 0 violations; classes 9 (profile drift) and 10 (calibrated friction thresholds) have no history (`unavailable`). Proposal: exit 0 with `pass-with-unavailable`, or `--allow-uncalibrated`. | not traced yet | plausible |
| A14 | P2 | semgrep medium `pipeline-default-dom-injection-sink` (`innerHTML` behind `escapeHtml()`) stayed below the threshold with no triage. Proposal: a medium XSS sink needs an explicit triage receipt. | Codex had 6 such medium findings (X7): 2 of 3 runners | plausible |
| A15 | P2 | `GUARD-DEVPLAN-SHELL` three times, one on `git checkout -b`. Proposal: document creating a branch without a worktree switch. | measured: 2 in design; Codex had 5 (X12) | confirmed |
| A16 | P2 | `GUARD-READ-TARGET` on `.claude/.main-session-model-identity-*`. | measured: 1 in phase 4 | confirmed, cause not traced |
| A17 | P2 | Proof paste echo: the PO pasted proofs that `proof-wait` had already collected (turns 9 and 10). | the same in Codex (X2) and Claude (report rows 13 and 14): all 3 runners | confirmed; the after-signing text must say "nothing to paste back" |
| A18 | P2 | Critic round 2 aborted twice on a typo in a directory name in the briefing. Proposal: validate briefing paths by machine before the dispatch. | measured: `GUARD-READ-TARGET-MISSING`, `CRITIC-VERDICT-JSON-REQUIRED` in the subagents | plausible |
| A19 | P2 | Subagents meet the closed shell grammar: `GUARD-READ-COMMAND-UNSUPPORTED` 4x, plus `node -e` in one Goldfish. Proposal: the Goldfish briefing names the grammar, without `node -e`. | Claude subagents 20x, Codex 15x: all 3 runners | confirmed |
| A20 | P3 | `ONESHOT-VERIFY-RED` once from a transient `WIN-AUTH-OPEN`. | not traced yet | plausible |
| A21 | P3 | Test first is not separately provable when a slice is one commit (no RED commit before the code commit). | Codex: no semantic RED in one slice (X15); Claude recorded `slice-*-red-evidence.txt`; a RED artifact per slice in the hand-back closes it | plausible |
| A22 | P3 | Antigravity subagent writes are `orchestrator-attested`, with no OS-isolated host witness. | known runner limit | note |
| A23 | note | Vertical-slice gate not fired (a 3-wave plan instead); Advisor consented, never used. | the same on Claude and Codex: 3 of 3 runners | note; Claude report already lists both |
| A24 | note | Positive: after "folge den empfehlungen" the run went 161.5 minutes on its own, with no needless question. The same "follow the recommendations" turn appears in all three runs. | see the Claude report (PO intervention 4): offer "accept all recommendations" as the default answer of the design question set | proposal |

## PO decisions (tiles, 2026-11-27)

1. **Scope:**
   - All bugs, every P0 to P2 row and the small toil fixes of this file and
     of the Codex file go into C68, together with VEP-DRIFT
     (`consumer-verify-drift-2026-11-27.md`); bugs come first.
   - Three large items get only an ADR draft and a backlog item in C68 and
     are built in C69: the OS sandbox or Node `--permission` for
     `stakes: critical` (A6), the cross-runner event stream (X6) and the
     effort profile per risk (X7).
2. **A5:** a new write-free role `browser-verifier` in the Verify phase on
   all three runners. It opens the built product headless or over
   `file://`, checks the console, the viewports and the core paths, and
   writes its report as evidence; it writes no product file. A new role
   needs an ADR (EL-04).
3. **A7 and the separate Critic signature:** see the PO decision in
   `third-signature-at-close-2026-11-27.md`. Two signatures at the end,
   and the root cause of the missing isolation is fixed on top.

Token note: pot (c), pure pipeline administration, is 70.5 % of cache-read
(100.5 M), almost all in the long main session. Every refusal and retry
re-reads that context. That is the cost lever behind A1, A2 and A3, more than
their minutes.

Not proven here: the Windows behaviour of any fix. This machine only pins
the mechanisms.
