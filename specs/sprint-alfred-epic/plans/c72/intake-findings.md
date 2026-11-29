# Candidate 72 intake: findings from the candidate 71/71b/71c test round (2026-11-29)

Single source of truth for the next candidate. Every finding from the four live test runs (and the PO's earlier field reports) is recorded here once. A finding seen on several runners is ONE row with all runners listed. This document is updated on every transcript pass; the transcripts themselves are private material and are never copied here.

## Sources

| Run | Runner and platform | Project kind | Furthest phase observed | Transcript pass |
|---|---|---|---|---|
| R1 | Claude Code, WSL | greenfield | Critic (6 groups running) | 2 |
| R2 | Codex CLI, WSL | greenfield | Critic start (critic-high-risk) | 2 |
| R3 | Antigravity, Windows | existing repository | Critic round 3 FAIL, spec addendum awaiting PO signature | 2 |
| R4 | Claude Code, Windows | greenfield | Verify (boundary-policy override armed) | 2 |
| F1 | Antigravity, WSL | existing repository | PO field report: present-plan deadlock | PO report |
| F2 | Antigravity, Windows | existing repository | PO field report: close and push-evidence chain | PO report |

Severity: **B** blocker (no safe way forward without a fix), **M** major (forward only through manual recovery, a PO round or large cost), **m** minor (one or two wasted calls, misleading text). Status: **open**, **fixed-71c** (shipped in candidate 71c), **built-c72** (built in the c72 clone, not shipped), **verify** (fix shipped, field confirmation pending).

## A. Already handled

| ID | Finding | Runs | Status |
|---|---|---|---|
| A1 | present-plan's boundary preview ignored accepted `boundary-policy.json` ratchet exceptions, so an adopted repository deadlocked in draft | F1 | fixed-71c, verify |
| A2 | an invalid design block (`repositoryKind`, `fitnessModel.revision`) passed submit-plan and present-plan and failed only at materialize-architecture after the PO's signature | F1 | fixed-71c (refused before the signature, with its field), verify |
| A3 | the close's frozen-candidate scan stopped on the untracked `evidence/verify-candidate.json` the step before it wrote | F2 | fixed-71c (snapshot scan), verify |
| A4 | a `.gitignore` commit that only adds `/evidence/` ended the Critic evidence carry (VEP-CVL-CARRY-CONTENT-CHANGED) | F2 | fixed-71c, verify |
| A5 | a Codex worker start that did not bind said "no prepared dispatch" without naming the differing field | R2 | fixed-71c (diagnostic only; see B3) |
| A6 | the signature line promised the agent always sees the signature | PO | fixed-71c (honest wording, en/de) |
| A7 | Windows onboarding stopped at apply-portable-seed on a non-canonical inherited DACL | R4, R3 | fixed-71b, confirmed in R4 |

## B. Cross-runner and major findings (open)

| ID | Sev | Finding | Runs | Component | Proposed fix |
|---|---|---|---|---|---|
| B1 | M | **Host commit at the Goldfish stop fails with parallel workers.** A stop sees another slice's untracked RED evidence (AGY-HOST-COMMIT-PATH-MISMATCH), or the path list is unsorted (NGHR-FINAL-SHAPE paths-unsorted). Recovery is manual each time (handback file, plan, unstage, apply); GHCR-STAGED and GHCR-PLAN-DIGEST-MISMATCH on the way. Codex runs report AGY-prefixed codes. Counts: R1 4 of 7 stops, R2 5 of 7, R4 1 of 10. | R1 R2 R4 | native Goldfish stop hook, wait-host-commit, goldfish-host-commit-recover | each dispatch claims its own RED-evidence path and the host commit includes it; the stop check ignores paths declared by other live dispatches; sort before comparing; runner-neutral code names |
| B2 | M | **A plugin install during a run breaks the session in several hidden ways.** HOOK-SNAPSHOT-STALE surfaces behind NATIVE-HOST-COMMIT-GUARD-OR-GIT-FAILED or AGY-HOST-COMMIT-DRIFT; a PO signature just given is refused with HGO-PLUGIN-DRIFT; the runtime reads as onboarding "invalid" or GUARD-LIFECYCLE-NOT-READY while runner-profile inspect says ready. | R1 R2 R3 R4 | pre-commit hook snapshot, guard-human-override, preflight | the stop and override paths name the stale snapshot and its one repair; preflight says "refresh hooks / initialize runtime" itself; bind an override proof to the contract, not the build, or warn before signing when a newer view is installed |
| B3 | M | **An unbound Codex worker runs as if it were the coordinator.** Attempt 1 (plugin c4672ee): prepare, then spawn 11 s later with the same arguments as the successful attempt 2. The child's own preflight reported MODEL-ROLE-SESSION-IDENTITY-CONFLICT / unbound-no-session-identity yet read as ready; its first product write hit GUARD-EL01-STAGE0-EXCEEDED. 71c changed no binding logic; the likely cause (unproven) is a stale SubagentStart hook registration after the mid-session install, healed by the 19:05 re-bootstrap. | R2 | SubagentStart bind, child preflight, guard-el01-tripwire | the child preflight refuses hard on an unbound identity; the coordinator preflight detects hooks staler than the installed plugin; keep the 71c field diagnostic |
| B4 | M | **Writer output hits the stage-0 commit bound.** Commits of materialize-architecture, push-threat-model and design output under `Dispatch: stage-0 (elephant)` are refused (GIT-03-STAGE0-EXCEEDS-BOUND); agents guess the writer trailer. | R1 R2 R4 | commit-msg hook (ADR-0101), writers | every writer prints the exact commit command with its trailer; writer output paths are exempt from the stage-0 bound |
| B5 | M | **Dispatch and Critic preparation is found by trial and error.** No `--help` on module-slice-proposal, slice-queue, dispatch-briefing, prepare-dispatch, commit-pipeline-owned; `prepare-dispatch --print-template` found only after compaction. The critic-round prepare chain refused four times in a row: PREP-ARGUMENT (route-id, adapter, provider required, values not named), commit-required (exit 2), SCF-REQUEST-PLACEHOLDER (taskId in a generated file), CDP-REVIEW-ADMISSION (no reason, no repair). Then DISPATCH-MODEL-MISSING on all six Critic launches. About 25 calls in R1 for the package, about 15 for the Critic. | R1 R3 R4 | prepare-dispatch, critic-dispatch-preflight, session-critic-finalizer, guard-dispatch | uniform `--help` that never runs; refusals name the valid values; generated requests carry real values; every rejection carries its finding and repair; prepare prints the exact Agent call parameters, including model |
| B6 | M | **The module wave order fights a thin vertical path.** DBG-VERTICAL-SLICE-FIRST and DBG-MODULE-NOT-RUNNABLE: a thin path across core, shopping and home releases no slice, so extra workers had to be dispatched only to release modules (R4: about 25 calls, 2 extra workers). `--max-serial-depth 4` overrode MSP-SERIAL-DEPTH-EXCEEDED with no PO signal; `slice-queue wave` printed an empty wave after the first slice. | R1 R4 | dispatch-briefing, module-slice-proposal, slice-queue | a dispatch may declare which slices it releases; the serial-depth check runs in the design review; a depth override needs the PO; `wave` reads the PRD module cut |
| B7 | M | **The boundary policy fights the work it governs.** (a) Verify on an existing repository requires `architecture/boundary-policy.json`; the Critic then fails that very file as outside the Spec scope, costing a spec addendum, another critical signature and another round (R3). (b) A dependency the design intends (pwa to core) is a forbidden-dependency, and an exception is possible only through a signed human override (ADR-0096), about 4.5 min per routine exception (R4). GUARD-GATE-STRENGTH-SHELL matches the file name in any command and names no route. | R3 R4 | architecture-boundary-check, guard-gate-strength, Critic scope | a file the Pipeline requires is in scope by declaration; the policy is written at adoption; the dependency graph is checked in the design review and at `--write-policy`; a guided propose-exception route with one signature; the guard message names the override route |
| B8 | M | **Signature ceremonies pile up and expire.** About 7 signatures for one feature (GS-1 three times, adoption renewal, design, critical authorization, residual acceptance twice, spec addendum). HGO-EXPIRED: the 30-minute window lapses while the PO is away; a GS-1 override for a trivial `pipeline.user.yaml` correction took about 20 h wall time; an accepted residual from a closed feature blocks the next feature's Critic admission and is signed again. | R3 | guard-human-override, residual acceptance, GS-1 | refreeze an expired request instead of discarding it, and say before signing that the window is 30 min; carry accepted residuals across successor features; group ceremonies of one feature where the authority allows it |
| B9 | M | **Critic admission refusals give no way forward.** CCA-EVIDENCE-DIGEST ("no sanctioned self-service recovery") and CCA-MANIFEST-READ (start from another base): about 1 h lost and a successor feature opened. | R3 | critic-dispatch-preflight, critic course admission | a typed recovery for each code, or the condition is caught at approve-plan or set-phase |
| B10 | M | **The proof wait is hard to start.** PROOF-WAIT-ARGS rejects a proof path with backslashes and does not say why (Windows, about 12 calls). GUARD-PROOF-WAIT-COMMAND-NOT-SHOWN refuses although the signing command is in the same turn's text (R1 once, R4 three times). | R1 R4 | proof-wait, signed-proof-wait, its guard | normalize separators, or print the proof path in the accepted form; the refusal names the rule; accept a command printed in the same turn |
| B11 | M | **Transient Windows state-authority conflict.** SDC-AUTHORITY-UNAVAILABLE (WIN-AUTH-OPEN) on the first submit-plan; the printed repair command is unquoted (the shell ate the backslashes); `heal` is blocked in draft; a plain retry worked. | R4 | state-authority route, session-authority-repair | one bounded automatic retry inside the writer; print repair commands quoted for the runner's shell; no `heal` hint when inspect finds nothing |
| B12 | M | **Codex prepare sends the full briefing by default.** briefingDelivery full-text (about 6.7k tokens) unless PIPELINE_CODEX_BRIEFING_BY_REFERENCE=supported, which the agent found only in the source. | R2 | codex-native-dispatch-prepare | pointer delivery by default on Codex, or the output says why full text was chosen and how to switch |
| B13 | M | **Hook latency per tool call.** Measured: one PreToolUse Bash hook 1131 ms (R4); dispatcher base cost about 550 ms on Windows. Estimated from timestamps: Codex 3-5 s overhead per call (`git add` 2.3 s wall for 0 s exec), Antigravity on Windows 8-25 s between simple calls, commits 20-30 s. | R2 R3 R4 | pretool-dispatch, guard module loading, runner adapters | measure per runner with hook-bench; cut module loading in the dispatcher (applies to every platform) |
| B14 | M | **Path tokens in PRD prose count as module paths.** ARCHITECTURE-FITNESS-NOT-READY at submit-plan from `architecture/adoption-state.json` mentioned in prose; one extra commit and a delta design-review round. | R3 | architecture fitness, plan-surface scan | scan declared design fields only, or name the token in the repair |
| B15 | M | **Address namespace bound hit at the first Goldfish stop.** NGHF-PENDING-UNAVAILABLE: 4097 entries exceed the 4096 bound, left behind by earlier test projects; repair needed session-power-address-repair plan/apply (1.1 MB plan output) and two SAR-ARGS refusals. | R1 | session power address namespace | preflight detects the bound and prunes absent-repository slots; repair arguments named in the refusal |
| B16 | M | **Main integration refused after the last slice.** `native-item-targeted-evidence-required`; the agent moved on after `slice-queue report` showed 10 of 10 done. | R4 | native item integration | open: read the refusal in the next pass, then decide |

## C. Minor findings and toil (open)

| ID | Finding | Runs | Proposed fix |
|---|---|---|---|
| C1 | DBG-CHECK-NODE-TEST-DIRECTORY reads prose after the test paths in a check string as directories; set-phase refuses `node --test tests/` only at implementation entry | R1 R4 | tokenize check commands strictly or use a command-only field; validate the verify command at submit-plan |
| C2 | design-review receipt: DRC-OUT-PARENT-MISSING says to create `evidence/`, guard-devplan then blocks it; DRC-FINDINGS-SPLIT rejects a resolved blocker and forces a round; DBG-DESIGN-REVIEW-NOT-GENERATED calls a readiness dispatch a "critic" dispatch and passed on a retry 7 s later | R1 | point to the feature's specs folder; accept resolved items; correct wording and name the cause |
| C3 | create-adr refuses on an empty architecture map without saying "bind first"; ADR-DRAFT-UNBOUND | R1 | name the bind step in the refusal |
| C4 | guard-push refuses `git commit -m` with `( ) $` using a push message, so every commit takes write, add and commit -F; RED evidence and pipeline output get separate commits | R1 R2 R3 R4 | admit a plain `-m` with `--trailer`; one commit helper that writes message and trailers; the host commit includes the dispatch's evidence |
| C5 | the Spec sha256 is copied into the PRD by hand (4 times in R1, 6 calls in R4) | R1 R4 | an auto-seal step |
| C6 | a parse error on `--help` offers an HGO-EXTERNAL-ADAPTER-BOUNDARY human-override route | R2 | no override plan for a parse error |
| C7 | GUARD-DEVPLAN-SCRATCH-SCRIPT-PRODUCT-WRITE refuses a verification script that spawns a browser and writes only under scratch/; the W1 scan also blocks the Elephant's own scratch helpers | R2, Elephant | a declared verification-evidence route; move reusable helpers into scripts/ |
| C8 | sandbox EPERM (capture-evidence, rev-parse, signing toolchain) is reported as a home-directory problem; the escalated retry works | R2 | name the sandbox boundary and the host-authorized retry |
| C9 | more than 100 `require_escalated` calls in one Codex run | R2 | one covered-actions grant for host-owned Pipeline scripts |
| C10 | Windows shell friction: `-encodedCommand` leaks into git argv, `ls -la` refused, rg missing though the guidance names it, `npx` ENOENT (needs `npx.cmd`), CRLF warnings on every add, `/d/...` git-bash paths read as outside the root | R3 R4 | normalize git-bash paths before the scope check; spawn `npx.cmd` on Windows; guidance per shell |
| C11 | CDI-DIRTY-CANDIDATE and CPO-FOREIGN-CHANGES contradict each other on committing the state file; RDP-REQUIRED-PATH / RDP-REQUIRED-BLOB; FPR-DELTA-INPUT-PATH writes a skeleton and refuses; finalizer and delta requests written by hand | R3 | one consistent instruction; generated request files |
| C12 | BEP-PLAYWRIGHT-PACKAGE-UNAVAILABLE with no fallback evidence named | R4 | name the accepted substitute for a static app |
| C13 | model-role bootstrap reports MODEL-ROLE-BOOTSTRAP-POLICY-REQUIRED on every start; MODEL-ROLE-SELECT-ROUTE-UNAVAILABLE from a route the documentation names | R3 R4 R1 | quiet the expected status; correct the documented route |
| C14 | the critic-review skill was started forked while the main session also prepared the Critic by hand | R1 | one route, stated in the skill |
| C15 | context cost: compaction after 28 min (R1); about 337k cached tokens per turn (R4); skill and briefing re-reads in every Codex child | R1 R2 R4 | a compact status command instead of large reference loads; a shorter child pointer |
| C16 | GUARD-LIFECYCLE-NOT-READY before the bootstrap bind gives no explicit next command and blocks a read-only `npm ls` | R1 | name the next command; admit read-only probes |

## D. Carried over from earlier intake

| ID | Finding | Status |
|---|---|---|
| D1 | why the agent's signature wait sometimes misses a signature | not reproduced in R1, R3, R4; unclear in R2 (the agent checked itself); keep open |
| D2 | the dispatcher base cost (about 550 ms on Windows) | see B13 |
| D3 | C71 leftovers: case-completion row adapter-guard-evaluate-tests; GP ssh cases POSIX-only; in-process guard body keeps running after an adapter timeout; docs/state.md rotation | open |
| D4 | po-human-approval.test.mjs C30I-S6: 7 reds that already existed before C71c (mistyped-passphrase ceremony) | open, triage |

## Verification still pending in the live runs

- F2/R3: whether the close, the `/evidence/` ignore commit and the 71c pushEvidence pass (A3, A4).
- F1: whether present-plan passes after 71c (A1); not covered by a transcript reader.
- R1, R2, R4: Critic verdicts, close and push.
