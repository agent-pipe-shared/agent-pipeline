# Candidate 75 — intake (2026-12-01, second PC)

Base: `81838429b` on `feat/sprint-alfred` (C74 stamp `00624914c`, published on `origin`, installed here).
Source of every item: the "Not in C74" list of
[the C74 handover](../c74/handover-second-pc-2026-11-30.md), each re-checked against the current
code and the held-patch notes named in its row. The coverage audit `scratch/c73/coverage-audit-c74.md`
lives on the build PC only; an item whose detail exists only there says so and is not reconstructed
from its label.

Inputs still to come: the C74 Full Verify after install (running, label `c74fv`), and the PO's
greenfield reports of 2026-12-01. Both are triaged into this file, each finding checked against
the code and earlier decisions, before any slice is cut.

## A. Buildable now (Elephant or Goldfish, no gate change)

| Id | Item | Re-check on `81838429b` |
|---|---|---|
| A1 | `prepareGoldfishDispatch` passes the root's notice store (`ddf269c7a`), but no case proves the second preparation of the same slice and round stays silent | `scripts/prepare-dispatch.test.mjs:56-77` covers rounds 4/5 and the absent cases only; the once-rule is pinned at the library level (`lib/module-slice-proposal.test.mjs:447-464`), not through `prepareGoldfishDispatch`. Open. |
| A2 | W9 window: a native stop that dies after the association write but before the `releasing` rewrite | named uncovered in the C74 handover; cases NGPS1C/NGPS1D cover the two windows around it. Open; RED case first. |
| A3 | NGPS5 is timing-sensitive to heavy cases run after NGPS6 (the suite runs each case twice) | handover W9 follow-up. Measure in the C74 Full Verify result first. |
| A4 | sync-spawn ratchet measurement after apply (from the C72 line) | measurement only; run after the Full Verify, never beside it. |

Already delivered, struck: the stale glob refusal text of C49 (`lib/guard/read-command-diagnosis.mjs:27` now names the bounded stem glob); B20 lockfile warning at implementation entry (C73 G3 item 7).

## B. PO tiles (gate semantics or a recorded decision would change)

**Register entries (PO tiles, 2026-12-01):**
- **T-LAT — build in C75:** the fail-closed lifecycle gate may trust a cached onboarding-readiness receipt between calls. The receipt is bound to the plugin version, HEAD and the digests of the onboarding inputs, with a short lifetime. Any mismatch, or a receipt that cannot be read, forces the full `inspectProjectOnboardingV3` check. Needs an ADR addendum on the lifecycle gate before the build. The gain is measured with `hook-bench.mjs` before and after.
- **T-S1b — no:** ADR-0119 Decision 4 stands. The commit-msg hook keeps the `stagedCommit` exemption, and write protection stays on the tool layer.
- **T-S7 — derived status AND promotion:** a wave status derived from commits is shown ("done, derived from commits") and may also promote dependent slices. The PO chose this over the reading-only recommendation, accepting the weaker proof chain. The derivation must still hold the three conditions of the C73 S7 notes: checker sources unchanged since the integrating commit; a terminal dispatch record whose `changedFiles` cover the commit; the result marked as derived. Needs an ADR addendum.
- Report intake: the PO names the greenfield report paths when they exist. Meanwhile the Elephant watches the three live runs (Antigravity and Codex on WSL, Claude on Windows) read-only, about every 10 minutes, with `scripts/greenfield-watch/`. Findings are logged in `scratch/c75/gf-findings.md`.

| Id | Question | Source |
|---|---|---|
| T-LAT | Read/Bash hook latency: a cached onboarding-readiness receipt the fail-closed lifecycle gate trusts between calls (changes when that gate refuses), or keep the per-call `inspectProjectOnboardingV3` | C74 handover, W6 notes |
| T-S1b | Commit-level refusal of a staged product path with no active feature (commit-msg hook drops the `stagedCommit` exemption for that case); reverses ADR-0119 Decision 4 for the commit lane | `held-patches/c73-s1b-…notes.md` item 3 (recommended there) |
| T-S7 | Derived wave status from commits: reading status only ("done, derived from commits"), or also promote dependents from derived state | `held-patches/c73-s7-…notes.md` NGHS12 (reading-only recommended there) |
| T-PY | Should the lifecycle guard refuse an inline interpreter program (`python -c`, `node -e`) in a READY session; today only guard-push refuses it | `held-patches/c73-r1-…notes.md` item 4 |
| T-GREP | `git grep` with a backslash inside a double-quoted pattern, and an unquoted `<sha>^{tree}`: admit (restates Ruling 81 option B / decision S pins) or keep refused | `held-patches/c73-s2-…notes.md` item 2 |
| T-PUSHB | `commandIsGitPush` option B false positives (`git commit -m "$(date)"` etc.) and the push recovery route of the override planner | `held-patches/c73-r1-…notes.md`, `c72-w1h-…notes.md` |
| T-AG8 | More `specs/*` files counted as Pipeline-owned in fitness class 1 (an existing case pins `specs/f/plan.json` as unresolved) | `held-patches/c73-g6-…notes.md` |
| T-C9 | Codex escalations per dispatch (~4-8): widen the onboarding consent to cover `prepare` and the host-commit wait, or keep | `held-patches/c74-w4a-…notes.md` |
| T-B27 | B27 enforcement half: a dispatch gate comparing the envelope's plugin view with the installed one | C74 handover |
| T-D1 | A serial-depth approval kind (C72b-d1 refuses `*-PO-REQUIRED` with no record route) | C74 handover |
| T-RED, T-C28 | "RED block/warn" and C28 | detail only in the build PC's coverage audit; not reconstructed here |

## C. Live measurement only (no build before the measurement)

B17 (Antigravity Stop payload), F:25 (preflight killed at ~15 s), AG10/C47 (AGY brain read authority), AG11, C10, D4, F:190, the B13 latency line on live Codex/AGY, CX16/21/22/24/25, AG9, E-1, Windows EPERM, the admin-overhead re-measure (next greenfield), and the doubtful "fixed" claims of the handover (C42/C26, CX14d, CX5, W2 EROFS, C62 gain, F:134, S4c, the NGPS 2-of-6 rate, AG1).

## D. Waits on the 2026-12-01 greenfield reports

Report paths to be named by the PO; each finding is verified against code and prior decisions before it becomes a slice.

### Live watch findings (runs `*_070_15`, installed C74; verified against `14d4d9872`)

| Id | Runner | Finding | Verified cause | Class |
|---|---|---|---|---|
| GW-1 | Claude/Windows | `git config --local --get user.name` refused as not read-only (PowerShell; the Bash lane shares the rule) | `lib/guard/shell-grammar-core-1.mjs:846` accepts get mode only when `--get`/`--get-all`/`--get-regexp` is the FIRST argument; a scope flag before it (`--local --get`) fails, although `--local` is in the pure-flag set | bug, buildable |
| GW-2 | Claude/Windows | after a Spec edit on a bound draft, `intake-spec-marker-plan` refuses with `INTAKE-SPEC-MARKER-AUTHORITY: mechanical staging repair requires absent-pristine continuity` and names no other route; the agent wrote its own hash script (refused), then grepped the plugin sources | `lib/onboarding-continuity-c34-9.mjs:533`; the existing repair for that state is `submit-plan`, which seals the digest into a draft PRD (`scripts/pipeline-state-c34-14.mjs:138-146`, C72 W2-P C5). The `KICKOFF-PROMOTION-PRD-SPEC-MARKER-MISMATCH` text also points only at the intake verb | refusal text, buildable |
| GW-3 | Codex/WSL | `codex-design-readiness-bootstrap.mjs --help` refused (no usable help); the agent reached for it because the reviewer agent names it | `agents/readiness-reviewer.md:14-16` names `codex-design-readiness-bootstrap.mjs` and `runner-design-readiness-bootstrap.mjs` as the call sites; both return `DESIGN-COURSE-RETIRED`. The live route is `prepare-dispatch.mjs design-review`, a native child, then `design-review-receipt.mjs create` | doc drift, buildable (check the vendored and runner agent copies too) |
| GW-4 | Codex/WSL | `pipeline-state.mjs prepare-seal` in the sandbox: `SDC-AUTHORITY-UNAVAILABLE registry-lock-create-failed: EROFS`; the escalated retry passed | the C74 W2 message works live and names the cause; it says "check that .git is writable" but not the Codex repair (rerun the same command escalated). 23 escalated calls before plan approval | message refinement; escalation count goes to T-C9 |
| GW-5 | Antigravity/WSL | `submit-plan` refused `PLR-HANDOFF-NO-JOURNEY ... AC-14 (no asserted effect)` twice although AC-14 had an `Asserts:` clause; the agent read `plan-handoff-readiness.mjs` and `spec-journey-coverage.mjs` and found that an HTML literal in the clause was the cause; one extra delta review round ran in between | `lib/spec-journey-coverage.mjs:39` `PLACEHOLDER` reads a literal such as `<script>` (`<` + letter) as an unfilled skeleton placeholder, and `plan-handoff-readiness.mjs:262` then reports "no asserted effect" instead of naming the placeholder-like text. To confirm with a RED case: the refusal should name the matched literal (and say a code span or `&lt;` avoids it) | refusal text (maybe code-span tolerance), buildable |
| GW-6 | Codex/WSL | a design-phase commit of Pipeline-written approval evidence (3 files, 122 lines) was refused `GIT-03-STAGE0-EXCEEDS-BOUND`; the agent read ~8 plugin sources before it used `Dispatch: design (elephant)` | `lib/stage0-commit-footprint.mjs:175` names only the Goldfish and `elephant-generated` routes; the design-phase route `Dispatch: design (elephant)` that `lib/writer-commit-capability.mjs:103` documents for exactly this case is missing from the repair text. Recurred on Antigravity at 20:43 (materialize-architecture output, 4 files); that agent then chose `Dispatch: scripts/pipeline-state.mjs (elephant-generated)`. Recurred on Claude/Windows at 21:58 (materialize-architecture output, 5 files): all three runners hit it at the same step | refusal text, buildable (the materialize-architecture output could also name its own commit route) |
| GW-7 | Claude/Windows | `onboarding-init` hit `SDC-AUTHORITY-UNAVAILABLE (WIN-AUTH-OPEN)`; the repair says inspect, then repeat the command once; the agent ran `session-authority-repair.mjs heal` instead (refused by the PowerShell grammar), then the preflight ran over 120 s and was moved to the background, then `ready` | the transient Windows open conflict and the repair text work; the cost is the >120 s preflight on Windows (the F:25 carry-over) | measure: preflight duration on Windows |
| GW-8 | Codex/WSL | `module-slice-proposal` refused `MSP-SERIAL-DEPTH-PO-REQUIRED` (4 serial slices, cap 3) and `slice-queue` `SQ-SERIAL-DEPTH-PO-REQUIRED` | the open tile T-D1 (no record route for a serial-depth approval) is hit live | PO tile T-D1 |
| GW-9 | Claude/Windows | the session has NO Bash tool (0 Bash, 44 PowerShell calls; the 070_12 run on the same machine had 736 Bash calls, Claude Code 2.1.332 then, 2.1.333 now). After ~30 min of design work the agent stopped: the PowerShell lane admits only read-only git and the read-only/plan/binding verbs of sanctioned scripts, so no commit and no mutating Pipeline step can run | `lib/guard/powershell-dialect.mjs:274-288`, `lib/guard/evaluate.mjs:441-453` (PowerShell lane by design). Claude Code docs (setup, env-vars): without a detected Git Bash only the PowerShell tool is offered; repair `settings.json` `env.CLAUDE_CODE_GIT_BASH_PATH` = path of `bash.exe`, new session. The bootstrap never says so: a Claude session on win32 without a Bash tool should be a typed preflight stop with that repair, before any design work | product gap, buildable (preflight + doc); the agent's claim "no tool is missing" is wrong: Git Bash was not detected. Resolved live 21:02: Git lives at a non-standard `<git root>` on another drive (`git.exe` under `ucrt64\bin`, `bash.exe` under `bin` and `usr\bin`); with `env.CLAUDE_CODE_GIT_BASH_PATH = <git root>\bin\bash.exe` and a resumed session the Bash tool is back. The preflight's typed stop could probe the same candidates (`<git root>\bin\bash.exe`) and print the exact settings line |
| GW-10 | Codex/WSL | three Goldfish dispatched side by side (SHOPPING, CHORES, EXPENSES, prepared and spawned within ~50 s); SHOPPING and EXPENSES host-committed, CHORES stopped at 20:58:12 with `NGHF-PENDING-UNAVAILABLE` / `NGHS-CODEX-PENDING-MISSING` although its child ran cleanly (RED, GREEN, targeted checks, no refusal); the Elephant recovered with `goldfish-host-commit-recover.mjs plan` (`GHCR-READY`) | `lib/native-goldfish-host-state-part-2.mjs:56-73` `readNativeCodexPending`: the bare `catch` maps every failure (association missing, pending file missing, a read error such as a lock or EROFS) to the one reason, so the transcript cannot tell which read failed. Root cause NOT determined. Fix: carry the failing read and its error code in the reason; then re-measure the parallel-stop rate (the open "NGPS 2-of-6" item) | diagnosability bug, buildable; root cause open (measure) |
| GW-11 | Claude/Windows (Bash lane, after resume) | in draft, `pipeline-state.mjs inspect --root <dir>` and `bind-adr-proposals.mjs` with a doubled-backslash Windows path were refused `GUARD-DEVPLAN-SHELL` as "a shell write to a dev-plan-gated path ... no implementation authority"; the plain `inspect` and the single-quoted path then passed | the opaque-script lane frames a spelling outside the closed read-only/design shapes as an implementation write; the text should say the spelling is not one of the admitted shapes and print the nearest admitted one (`pipeline-state.mjs inspect` takes no `--root`; quote a Windows path once). Recurred 21:51: `approve-plan --by <name> --proof <file>` (flags approve-plan does not take) refused the same way while awaiting approval; `approve-plan --design-approval-request <file>` then passed | refusal text, minor |
| GW-12 | Claude/Windows | `submit-plan` ran BEFORE the first design review (21:13, review 21:16); the review found a real contradiction, six parallel Spec edits were refused (`awaiting-approval`), then `cancel-submitted-plan` returned the feature to draft. Antigravity and Codex ran the review first | `submit-plan` admits a package with no review receipt; the happy-path order (review, then submit) is only in `references/happy-path.md`. A one-line notice at `submit-plan` when no current review receipt exists ("run the design review first; a change after submit needs cancel-submitted-plan") would prevent the lock | notice, buildable, minor (no new refusal) |
| GW-13 | Claude/Windows | `present-plan` refused `DCC-REVIEW-DELTA-CHAIN ... readiness-r3.receipt.json: expected null, found null`; the second call (whole chain) passed | `lib/design-consistency-check.mjs:394` prints `expected: earlier.sha256, observed: later.previousReceiptSha256` even when both are null, so the text names no cause; it should say which receipt of the chain is missing or which `--previous` is absent | refusal text, buildable |
| GW-14 | Claude/Windows (Bash lane) | after `present-plan`, the agent ran the wait command that the Pipeline itself printed: three refusals `GUARD-PROOF-WAIT-COMMAND-NOT-SHOWN` (message not yet in the transcript; designed retry), then the Stop hook demanded a wait, and the fourth identical call was refused `GUARD-DEVPLAN-SHELL` (opaque-script, "awaiting-approval") — the automatic wait cannot start, the PO has to come back and say "done" | the printed command is `node "X:\\<dir>\\...\\proof-wait.mjs" --root "X:\\<dir>\\<project>" --proof scratch/... --timeout 570`: `lib/signed-proof-wait.mjs:111` quotes with `JSON.stringify`, doubling every backslash; the guard admits proof-wait only with the exact argv `--root <root>` (`lib/guard/command-catalogue.mjs:106`), so the printed spelling does not match the admitted shape (same pattern as GW-11). The exact mismatch point (word parser vs root form) is to be confirmed with a win32 pin; fix the renderer to print a spelling the guard admits (single quotes or forward slashes) and pin printed-equals-admitted on win32. CONFIRMED 21:47: the same wait re-spelled with single quotes and single backslashes (`node 'X:\<dir>\...\proof-wait.mjs' --root 'X:\<dir>\<project>' ...`) was admitted and ran; the PO signed at 21:50 and the approval was recorded | **P1 bug**, buildable: a Pipeline-printed command refused by its own guard |
| GW-15 | Antigravity/WSL | entering the Critic step: `prepare-dispatch.mjs critic-round --help` answers `PREP-ARGUMENT: critic-round takes prepare or close; got "--help"` (twice); `model-role-dispatch-select.mjs` answers `MODEL-ROLE-SELECT-ROUTE-UNAVAILABLE` for `duty.critic` on antigravity (only `duty.implement` available) | per-verb `--help` is not answered; the Critic route row for Antigravity is missing in the model-role selection although the Critic inherits (PO decision G20-43). Outcome: `critic-round --print-template` was refused the same way; `prepare-dispatch.mjs critic --print-template` answered; `critic-round prepare` asked for a commit (`commit-required`, owned-commit route) and then prepared; six Critic children ran in parallel with the inherited model. Not blocking; what remains is the unanswered per-verb `--help`/`--print-template` of `critic-round` | refusal text, minor |
| GW-16 | Antigravity/WSL | Critic round 1 (six parallel children): `critic-round close` stopped `CSM-CHILD-OUT-OF-SCOPE` (child group-3 cited a path of another entry) and offered as the first repair `dispatch-budget-grant.mjs ... CSM-CHILD-OUT-OF-SCOPE` plus SendMessage; the grant refused `agent-counter-missing` ("Only a Claude dispatch has a per-agent counter"); the agent then took the second route (fresh Critic for that entry) | `scripts/critic-split-merge.mjs:78-80` `repairRoute` is runner-agnostic; `scripts/dispatch-budget-grant.mjs:124` refuses on Codex and Antigravity by design. On those runners the merge should name only the fresh-Critic route | refusal text, buildable (runner-aware repair) |
| GW-17 | Claude/Windows (PO report 2026-12-02) | the one-shot close (`finish-feature.mjs --one-shot`, 04:34) stopped `ONESHOT-SECURITY-CAPABILITY-MISSING`: "cap.sca (osv-scanner): osv-scanner is not installed or its path is not trusted"; the agent asked the PO, then tried `winget install` (refused by the guard) although the scanner was already installed; the PO had to come back at 06:23 | three gaps, all code-verified: (1) the start preflight at 20:04 already reported `scanner-osv-scanner` `attended`, `untrusted_path`, `toolClass: required`, `deferred: false`, with the exact `trusted-tool-roots.json` fix (installed by winget under `<user-profile>\AppData\Local\Microsoft\WinGet\Packages\...`), but the finding is non-gating and the install-or-defer question lives only in the lazily loaded `onboarding-recovery.md`, so the session never asked; (2) the plan/implementation entry check (`pipeline-state-c34-5.mjs securityScannerEntryCheck` → `runToolchainPreflight`) probes only scanners the manifest enables with `enabled: true`, while the close (`security-scan-cli-support.mjs capabilityPlanFacts` → `isScannerEnabled`) reads an absent entry as `DEFAULT_ENABLED` (gitleaks, osv-scanner, semgrep on); onboarding seeds no `security.scanners` block, so the entry gate stayed silent at approve-plan and set-phase; (3) the close stop names no per-tool fix ("install, configure or enable"), so an installed-but-untrusted scanner reads as "install it" | **P1 bug**, buildable: (a) entry check uses the close's enablement rule; (b) the onboarding driver's first question round carries each open required scanner (install now or record a deferral, the C28e route); (c) the close stop names the readiness command that prints the machine's exact fix |
| — | Antigravity/WSL | suspected self-written review verdict | NOT a finding: the reviewer child sent its verdict at 20:23:12 (`send_message`); the Elephant filed that text at 20:24:20 | dismissed |

## E. GitHub Actions `cross-platform-smoke` (PO request 2026-12-01)

Red on every push since at least 2026-11-24 (runs 45336103885 C65, 45907927412 C66x, 46120025781 C68, 46585383956 C74 stamp), the same first failing step per platform each time; every later step on that platform is skipped, so further reds may be hidden behind these. Read from `gh run view 46585383956 --log-failed`:

| Id | Platform | Step | Failing case | First reading (to verify before a slice) |
|---|---|---|---|---|
| CI-1 | ubuntu-latest | Runner read guard boundary (the 11th of 12; all earlier steps green) | `hooks/guard-lifecycle-ready.test.mjs:9795` "greenfield passive PowerShell and native reads accept host-visible paths": exit 2, expected 0 (line 9850) | the case depends on host-visible paths that exist on the WSL build machine (`/mnt/c`, a Windows user profile) and not on a hosted runner; environment assumption in the test, or a guard read rule that needs that host |
| CI-2 | macos-latest | Passive host read boundary (2nd) | `lib/passive-read-policy.test.mjs:11` (assert :31) and `:83` (assert :100, "the approved transcript file is readable exactly"): false, expected true | macOS tmp lives under `/var` -> `/private/var` (symlink); an exact physical-root comparison of a realpath against a non-realpath approved root |
| CI-3 | windows-latest | Physical scratch boundary and fixture ceiling (1st) | `lib/physical-scratch-boundary.test.mjs:45` RC18C003 (`scratch\file`: true, expected false) and `lib/test-tmpdir.test.mjs` TT04 ("base override does not write directly into the base directory") | separator handling: a backslash path `scratch\file` classified as admitted where the case expects a refusal; TT04 path-shape check on win32 |

Verified 2026-12-01 against the code:

- **CI-1 is a product divergence, not a CI fluke.** The hosted Ubuntu runner has no ripgrep (an `optional` tool, `lib/toolchain-registry.mjs:107`). Reproduced locally with rg removed from PATH: the same assertion fails (line 9850, the project-root `Glob **/*.md`). Cause: the recursive tree screen `lib/passive-read-policy.mjs:269` `safeRecursiveTree` inventories with `rg --files`, which does NOT follow symbolic links, while the rg-less fallback follows them (`stat`). The fixture's in-root link `escape` points at a directory that holds `id_rsa` (written at line 9821): with rg the Glob is admitted (exit 0), without rg it is refused `GUARD-READ-TARGET` (probe `scratch/probe-ci1b.mjs`). The same read gets a different verdict depending on whether the host has rg. The fallback's verdict matches the standing D96 credential rule ("a link to a directory holding a key file stays refused", `lib/passive-read-policy.test.mjs`); the rg path is the looser one. **PO tile T-CI1 (2026-12-01): "loose everywhere"** — the rg-less fallback stops descending into symbolic links, as `rg --files` does (a link met during the walk is screened by its own and its target's name, not descended; the walk's start keeps resolving as today, so the D96 control for a target that IS a link to a key directory stays); the CI-1 expectation (exit 0) stands, and a pin runs the screen with and without rg and asserts the same verdict.
- **CI-2 test defect.** An additional recursive root must be its own physical path (`lib/passive-read-policy.mjs:484`, by design "exact physical boundaries"); the fixtures are made under `os.tmpdir()` and `/var/tmp`, which on macOS are symlinked (`/var` -> `/private/var`). Fix: realpath the fixture directory.
- **CI-3 test defect, both cases.** RC18C003 expects `scratch\file` refused on every platform, but the product deliberately reads `\` as a separator on win32 (`lib/physical-scratch-boundary.mjs:63-64`); the expectation must be platform-aware (refused off win32, admitted on win32; `C:\scratch\file` stays refused everywhere). TT04 counts path parts with `relative(...).split("/")`, which is one part on win32; split on both separators.
- Every platform stops at its first red step, so steps behind these (Windows from step 2, macOS from step 3, Ubuntu step 12) have never run on this branch since at least 2026-11-24; more reds can appear once these are fixed.

## F. C74 Full Verify after install (2026-12-01, commit `00624914c`, clone `~/fvc/c74`, label `c74fv`)

1325 steps, 10 red, 7618 s. Rerun alone (`scripts/clone-slice/rerun-reds.mjs`): `project-onboarding-temp-root-tests` (POTR04 `spawnSync ETIMEDOUT`) and `pretool-dispatch-latency-tests` (LAT-3, Edit median 3980 ms under full load) green alone -> load, no fix. Still red, each read from its red excerpt and checked against `git log`:

| Id | Suite | Cause | Class |
|---|---|---|---|
| FV-1 | `reference-path-check`, `reference-path-tests` | `docs/adr/0055-critical-human-proof-waiver.md:10` (and its plugin copy) and `docs/adr/0077-push-approvals-per-destination.md:379` name `plugins/pipeline-core/lib/critical-action-authorization.test.mjs`, which C74 W8 (`42b16db3f`) split into three topic suites | C74 regression, doc references |
| FV-2 | `g23-read-help-tests` G23C003 | `repository-mode-promote.mjs` gained a help branch in C74 W4a (`5e72dc9f4`) but is not on the guard's admitted help list | C74 regression |
| FV-3 | `sync-spawn-stdin-check` | new synchronous spawns with a stdin pipe: `plugins/pipeline-core/scripts/push-init.mjs:782` (C74 W4b) and `plugins/pipeline-core/scripts/wait-host-commit.mjs:112`; use `lib/sync-process.mjs` or stdin `ignore`; `codex-pretool-guard.mjs` baseline can drop 2 -> 1 | C74 regression |
| FV-4 | `module-inventory-tests` "is current and deterministically derived from the live map" | the generated architecture overview is stale against the live map; regenerate | derived file |
| FV-5 | `pin-advertised-git-to-head-pipeline-is-refused-tests` P2 | the pin reads `lib/guard/grammar-denials.mjs` for `grammarShapeLines()`; that file is now a re-export facade (declarations in `lib/grammar-denials-core.mjs`); point the pin at the core | pin follows code |
| FV-6 | `adapter-guard-evaluate-tests` GP-CHILD-ENV (`lib/adapter-guard-evaluate.test.mjs:685`) | the non-vacuity half runs the REAL `ssh` from the process PATH against host alias `github-share`; on a machine whose ssh config has that alias with a working key the probe succeeds and the expected failure line is absent. Machine-dependent test: give the non-vacuity half its own failing fake ssh instead of the host PATH | test defect (host-dependent) |
| FV-7 | `security-scan` (gitleaks 11) | 1 stale suppression line (`lib/pins/project-resource-budget-headroom-is-not-reported.test.mjs` 174 -> 175, repair route printed by the scanner); 10 `sourcegraph-access-token` hits in two C72b held-patch files (`held-patches/c72b-chain/15-04018a154.patch`, `held-patches/c72b-r1-...patch`), to review per value (PO rule 2026-11-04: per-value gate, no scan exemption) | review + per-value suppression |

## G. Build round 2026-12-01/02 (PO AFK: "build the transcript optimisations in parallel, autonomously")

Build clone `scratch/clones/c75`, rebuilt as `scratch/clones/c75b` on base `610e8e4c0` to drop a private fixture root from slice 7 (same tree `bd19334a1`; clone-slice route, plugin sources reach the tree only through the PO's apply script). Results on that tree: lifecycle guard suite 466/469 (3 skips); affected run 91 of 91 files green (direct importers plus a hand list); `post-sitting-checks.mjs` 10 of 10; `cc-changed` 0 rejected; exported as `held-patches/c75-chain` and rehearsed clean on `5bc998c37`. Open: the Full Verify after apply, the CI run on the next push (the red cross-platform-smoke steps are fixed only in the chain, and the steps behind them have never run), PO acceptance.

| Slice | Items | State |
|---|---|---|
| 1 | CI-1 (T-CI1: rg-less fallback descends no link; rg/no-rg parity pin), CI-2 (macOS physical fixture roots), CI-3 (win32 separators in RC18C003 and TT04) | committed in the clone; CI-1 step green with and without rg on PATH |
| 2 | FV-1 ADR-0055/0077 name the three split suites | committed; reference-path check green |
| 3 | FV-2 `repository-mode-promote` on the answering help list | committed; g23 green |
| 4 | FV-3 stdin closed for `push-init --target` and the wait-host-commit log read; baseline lowered | committed; check green |
| 5 | FV-4 architecture overview regenerated | committed |
| 6 | FV-5 git-pipeline pin matches the renderer call with arguments; FV-6 GP-CHILD-ENV non-vacuity with a failing fake ssh | committed |
| 7 | GW-14 win32 command rendering single-quotes (guard's win32 parse returns the exact argv; old form measured to double every backslash); happy-path pin restated (`& '`) | committed; lifecycle guard suite green. Edge: a win32 path holding `'` still renders in the JSON form (PO list) |
| 8 | GW-6 stage-0 repair names `Dispatch: design (elephant)`; GW-16 Critic merge names both runner routes; GW-13 delta-chain null message; GW-1 `git config --local --get`; GW-3 reviewer names the live route; GW-5 code spans are no placeholder and the literal is named; GW-2 marker refusal names submit-plan; GW-15 critic-round names its template forms; GW-10 the Codex pending read names the failing read and its error | committed; affected run green |
| 10 | GW-17 (a) the plan/implementation entry check fills absent scanner entries the close's way when a security gate is declared (`manifestWithCloseScannerDefaults`); (b) the onboarding driver's first round carries each open required scanner as a `requiredTool` ask (repair verbatim, `toolchain-defer` action; a fixture home and a failing probe add nothing; the Windows rights step stays last); (c) the one-shot close stop names the environment readiness command; `onboarding-recovery.md` says the ask is answered there once | committed in the clone (`55a834ee6`); onboarding-init 76/76, toolchain-preflight 59/59, finish-feature 226/226; affected run pending |
| 9 | GW-10 pin: a missing association and a lost pending file give distinct reasons under the one code (NGHS07/NGHS08 extended, no new case id) | committed; state regression + finalizer 105/105, onboarding-continuity 334/334; chain re-exported (9 commits, 1-8 byte-identical) and rehearsed clean |

**For the PO (not built in this round):**
- FV-7 gitleaks: 10 `sourcegraph-access-token` hits are commit hashes (`ba1ee7a33…`, `c763894ca…`) inside two C72b held-patch records; the reproduction gate accepts no commit hash for that rule, and earlier entries of this kind were added by PO tile (C20E). Decide: per-value `.gitleaksignore` entries computed by the adapter (as C20E), or another route. The eleventh hit is a line shift of an existing reviewed entry in `lib/pins/project-resource-budget-headroom-is-not-reported.test.mjs` (174 -> 175); its repair route is printed by the scanner but needs the reviewed value.
- GW-12 (notice before submit-plan when no current design-review receipt exists): needs a definition of "current receipt" before submit (the receipts bind a seal plan that does not exist yet); deferred.
- GW-9 (typed stop for a Claude win32 session without a Bash tool): the preflight cannot see which shell tool the session has; candidate design: the PreToolUse dispatcher sees `tool_name: "PowerShell"` on win32 under runner claude and prints the `CLAUDE_CODE_GIT_BASH_PATH` repair once per session. Needs a decision whether that notice may also block.
- GW-11 (opaque-script lane frames a misspelled design verb as an implementation write): text change in the dev-plan shell lane; not started.
- GW-4/GW-8: tiles T-C9 and T-D1 stay open.
- GW-14 edge: a win32 path that itself holds `'` keeps the JSON double-quoted form, which the guard's windows-direct dialect reads with doubled backslashes; rare (a project folder named with an apostrophe). Options: a PowerShell `''` escape inside single quotes (needs a guard-dialect check that it unescapes), or a typed refusal naming the folder.
- Privacy before the next push: the watch commits `ff5329d1f`, `5128550db` and `c043f6fc0` (unpushed) carried an operator's first name and Windows machine paths in GW-9/GW-11/GW-14; `af3d76de7` replaces them with placeholders, but the earlier blobs stay in the unpushed history. Rewriting history is not an agent step; the PO decides whether the push goes out as is or the range is squashed first.
- T-LAT: the ADR-0127 addendum (2026-12-02) is written ahead of the build. Its parameters are agent choices within the tile: lifetime 5 minutes, the bound input set (onboarding source, calibration, pipeline state, handover, project authority, private onboarding history, consent marker present/absent), and that inputs outside the binding (git configuration, App-Server and permission readbacks) are covered only by the lifetime. Change any of them by tile before the build lands.
- T-S7: no accepted ADR states the checker-snapshot gate it changes (NGHS12 lives only in code), so the tile is written as `docs/adr/draft-a-wave-status-derived-from-commits-may-release-dependents.md` (registry fault classes c-e only; the three C73 S7 conditions all required; derived release labelled on every surface; never writes the registry). It needs PO acceptance (numbering per ADR-0069) before the build. Its new governance classification moves the plugin mirror `reader-inputs/observation-doc-governance.json`, which the C75 apply script's derived-files step refreshes.
- GW-17 follow-ups (not built): (1) should an open required scanner stop the onboarding itself instead of asking (today: ask once, install now or defer, per C28e)? (2) the Claude project had no dependency manifest at all, yet the close requires `cap.sca` (osv-scanner) from the plugin-default control catalogue; whether `cap.sca` is required without a lockfile is a security-catalogue decision; (3) cosmetic: `toolchain-preflight.mjs --environment-readiness --root .` replaces every `.` in a cause with `<root>` (`sanitizeFindingCause` treats the root spelling `.` as a path form), so versions print as `2<root>7<root>1`.
- Two case-completion readings seen in this round are identical on the base tree, not candidate effects: `physical-scratch-boundary-tests` emits 0 ids but is accepted; `run-cc` rejects `native-goldfish-host-state-regression-tests` (NGHS06-09 unregistered, inline policy empty) although the C74 Full Verify ran it green.
- Chain `held-patches/c75-chain/po-apply-0.7-candidate75.sh` (9 commits on `610e8e4c0` plus derived files) is exported; the GW-14 fixture root was neutralised before export (the build clone `c75b` tree equals the tested `c75` tree, `bd19334a1`).

## H. PO tiles 2026-12-02 (answers to the section G list)

| Item | Decision |
|---|---|
| Privacy in the unpushed watch commits | the PO squashes the unpushed range before the next push (a history rewrite is the PO's step, never an agent's) |
| FV-7 gitleaks | per-value `.gitleaksignore` entries computed by the adapter, as C20E |
| GW-9 Claude win32 without a Bash tool | hard stop that names the repair (`CLAUDE_CODE_GIT_BASH_PATH`, restart) |
| T-S7 draft ADR | accepted: numbered and built in C75 |
| T-LAT receipt lifetime | 15 minutes (the ADR-0127 addendum said 5; amend it) |
| GW-17 open required scanner | the onboarding stops until each required scanner is ready (the stop names the repair), instead of asking once |
| GW-17 `cap.sca` | required only when the project carries a dependency manifest or lockfile; otherwise not applicable in the evidence (as Trivy) |
| GW-14 apostrophe edge | typed notice that names the folder name as the cause and the way on |
| Greenfield reports (AGY, Codex) | the Elephant reads both itself; findings, toil and improvements are C75 scope; decisions go to the PO as tiles |
| T-D1 serial depth | a serial-depth approval kind: the refusal names one command, the PO confirms in chat bound to plan and depth, then the queue goes on |
| T-C9 Codex escalations | the onboarding consent names `prepare` and the host-commit wait; the escalation justification points to it (design approval, push, release, overrides stay excluded) |
| GW-12 review first | `submit-plan` refuses when no design-review receipt exists for the current PRD/Spec state and names the review command |
| R-20 push auth | the push step takes the SSH identity as a named parameter and checks target and readback in the same step |
| T-PY inline interpreters | the lifecycle guard refuses `python -c` / `node -e` style programs in a ready session on every runner and names the admitted route |
| T-GREP git reads | admit `git grep` with a backslash in a double-quoted pattern and an unquoted `<sha>^{tree}` (Ruling 81 option B), with pins |
| T-PUSHB push detection | only a real `git push` call (also nested) counts as a push; pins in both directions |
| T-B27 plugin view | the dispatch gate refuses when the briefing's plugin view differs from the installed one and names the refresh command |
| T-AG8 specs files | Pipeline-written `specs/` files (plan.json, lifecycle.json, review and evidence files) count as Pipeline-owned in fitness class 1 |
| T-RED, T-C28 | not reconstructable here (detail only on the build PC); stay open |

## I. Greenfield 070_15 reports (AGY, Codex), read 2026-12-02

Read by the Elephant in full (`docs/pipeline-analyse-greenfield_<repo>.md` in the two consumer repos; repos stay read-only, names stay out). Claims are the reports' own; each is verified against code before it is built. Scope per PO 2026-12-02: findings, toil and improvements.

| Id | Runner | Report claim (evidence in the report) | Relation | Next |
|---|---|---|---|---|
| R-1 | AGY | Critic round cascade: `CSM-CHILD-OUT-OF-SCOPE` → grant refused `agent-counter-missing` → retry gives `CSM-CHILD-DUPLICATE` → `critic-round close --release` refuses `CRR-RELEASE-HAS-OUTPUT` → `RR-ARGS` → `prepare-dispatch` refuses `--confirm-full-round` without `--delta` (`PREP-ARGUMENT`); only a hand edit of the scratch finalization request recovered; ~2.1 M non-cache tokens, ~34 min lost (report P0) | GW-16 fixed only the first repair text | verify each link; tile on retry semantics |
| R-2 | AGY | 14 Critics ran on another model than the briefing declared (`modelAssurance: declared-unobserved`); `usage-ledger --row` says "the transcript records no model" although the Antigravity transcript carries `model` per step (P0) | new | verify parser; tile warn or block on drift |
| R-3 | AGY | `usage-ledger --run --runner antigravity` fails `antigravity-brain-not-listable` (`runner-transcript-recovery.mjs`), forensics fall back to per-file rows (P0) | new | verify, build discovery |
| R-4 | AGY, Codex | signature wait: AGY 4× `PROOF-WAIT-TIMEOUT` overnight, PO unsure the morning after whether the proof is still valid; Codex: stop hints asked to start the wait, four 570 s windows, re-instructions (Codex P0 "durable resumable wait per gate") | GW-14 (Windows spelling only) | tile: validity in the card + stop polling after a timeout vs durable gate receipt |
| R-5 | AGY | `model-role-bootstrap.mjs` blocks on stdin in a non-TTY run; task aborted, fallback to legacy-v3 | new | verify, build |
| R-6 | AGY, Codex | design phase: `GUARD-DEVPLAN-SHELL` on `architecture-boundary-check.mjs --preview-prd` (AGY) and three times on design CLIs (Codex #268/#328/#460) | GW-11 family | verify the admitted design forms, build |
| R-7 | AGY | `PLR-HANDOFF-NO-JOURNEY` false positive: `<script type="module">` in an AC read as a `<...>` placeholder | GW-5 covered code spans only | verify, build |
| R-8 | AGY, Codex, Claude | `GIT-03-STAGE0-EXCEEDS-BOUND` when committing the materialize-architecture output (planned >3 files); Codex `GUARD-EL01-STAGE0-EXCEEDED` for doc work | GW-6 fixed the repair text only | tile: materialization output through the pipeline-owned commit route |
| R-9 | AGY, Codex | `CPO-FOREIGN-CHANGES` from `commit-pipeline-owned.mjs` for Critic lineage/evidence | new | verify which paths, build |
| R-10 | AGY | 23 min `CAPTURE-TIMEOUT` from one hanging test in a fix slice | new | build: a per-test timeout in the verify command proposal and the briefing |
| R-11 | AGY | `DBG-PACKAGE-PATH-MISSING` / `DBG-AC-ROW-MISSING` on the first greenfield package; `SCF-REQUEST-PLACEHOLDER` (`--task-id`); `BEP-FALLBACK-UNUSED` | agent errors with thin hints | verify texts, build hints |
| R-12 | AGY | `GUARD-READ-COMMAND-UNSUPPORTED` on `wc -l <dir>/*.js` (shell glob) | expected gate | check the refusal names the admitted form |
| R-13 | AGY | security triage: 7 identical safe `innerHTML` sinks needed 7 single receipts | new | tile: batch triage with per-line reason |
| R-14 | AGY, Codex | onboarding asks Git author name/mail although `git config` holds them; Codex: consent, intake and author/actor asked separately, two `EPERM`, sealing step again over the host | new | verify, build prefill (still confirmed) |
| R-15 | AGY | `architecture-fitness` classes 9-10 `unavailable` (exit 1) in a greenfield instead of `not-applicable` | new | verify, build |
| R-16 | Codex | browser evidence failed on the host; acceptance left the Android check open; the Critic found two defects a real browser shows and the DOM double hid (P0) | new | tile: browser capability at start + rule for browser-critical acceptance |
| R-17 | Codex | a Goldfish return was lost (Codex pending record missing), recovered from a commit, weaker attestation (P0) | GW-10 (reason text only) | verify the pending-record write, build atomic save + resume |
| R-18 | Codex | dynamic module access (`globalThis.modules`) stays "unconfirmed" in the boundary check | new | tile: static imports or contract tests for critical boundaries |
| R-19 | Codex | the first integrated, testable path appeared after eight implementation jobs; no own slice acceptance (P1) | T-S family | tile: early app shell |
| R-20 | Codex | read refusals `GUARD-READ-COMMAND-UNSUPPORTED` #92, `GUARD-READ-SCOPE-OUTSIDE-ROOT`, `GUARD-READ-TARGET-MISSING` (target not yet materialized); push needed a temporary SSH config and a narrower form | new | verify texts; tile push auth parameter |
| R-21 | Codex | `MODEL-ROLE-BOOTSTRAP-NO-COMMIT-YET`, `MODEL-ROLE-BOOTSTRAP-UNAVAILABLE` (`EROFS`) in the empty repo; `GUARD-ORCHESTRATOR-BUSY-POLL` | new | verify order, build |
| R-22 | Codex | audit bundle lacks child raw data and per-role cost; `usage-ledger` marks Codex sessions `unclassified`; `final-test-suite.json` says `fullVerify: not-run` beside a separate verify proof | new | verify, build classification + field text |
| R-23 | Codex | queue and architecture count serial depth differently (Storage → Shopping → Meals → App hit the serial limit) | new | verify |
| R-24 | Codex | OSV and Trivy were "not applicable" in the scan (no package sources) | supports the `cap.sca` tile (section H) | align the close capability plan with the scan |

**PO tiles 2026-12-02 on section I:** R-1 a shard retry carries `attempt: 2` and replaces attempt 1 in the merge (the discarded attempt stays visible in the evidence), with runner-aware repairs and a clean release route. R-2 the observed model is read from the transcript into the Critic lineage (`observed`), a drift is a visible warning in receipt and status (no block). R-4 the signature card names the command's validity, polling ends after one timeout with one sentence on how to go on, the next session checks the proof itself (no durable gate receipt). R-8 the materialization commits its own output through the pipeline-owned commit route; the stage-0 bound for hand commits stays. R-16 browser capability in the start check before design decisions; for a browser product without it, the device/browser check is a named open item with an owner in the acceptance. R-19 the slice plan puts a thin end-to-end path (shell plus one module, reload, error state) right after the foundation, checked automatically, no own PO gate. R-13 batch triage: one call over a list, one reason per finding, the same single receipts. R-18 unconfirmed boundary edges are a named open item in Verify and acceptance (no block).

## J. Coverage audit and wave 6 (2026-12-03)

The Elephant checked every P0 to P2 item of both reports against the code of the build clone. All AGY items are built. The Codex gaps went into packages V to Z.

**PO tiles 2026-12-03:**
- The Codex audit manifest is built in full in C75 (W).
- A documentation change on a browser product opens the R-16 browser item (Y).
- Onboarding asks one form after a writability probe (X).
- `GUARD-ORCHESTRATOR-BUSY-POLL` names one bounded wait as a typed retry action (Y).
- No asset or media toolchain check.
- The dead `writerCommitRoute` is removed (Z).

Packages:
- **V:** #460 slice proposal admitted, plus a per-test timeout in the verify proposal.
- **W:** run audit manifest with export and readback.
- **X:** one form plus a writability probe.
- **Y:** busy-poll retry action and the browser item for documentation changes.
- **Z:** the retired readiness producer is no longer named, probe scripts answer help, the close feeds the run manifest, and `writerCommitRoute` is removed.

The Elephant also fixed two things: the lib→scripts import of the close executor, and the contract-bypass ratchet (lowered to 1159).

The PO allowed assumptions instead of tiles while asleep. The assumptions behind these packages (A1 to A9: lane flags, the verify proposal form, the user-doc classifier, the browser evidence reader, consent outside the form, probe timing, export scope, late receipts, phase times) are to be clarified before the apply.

## K. Greenfield 070_15 report (Claude, Windows), read 2026-12-03

The report is in the consumer project's `docs/`; it was read without a write there. Each finding was checked against the code of the C75 build clone.

| # | Finding | Verdict against the code | Route |
|---|---|---|---|
| V1 | A shell `touch .claude/pipeline-state.json` is admitted. The empty legacy file turns readiness into `migration-required`, after which every Bash call is blocked, including the `rm` that would clean up. | Confirmed. `evaluate.mjs:553` protects the state path only for write tools; the legacy-retirement rule is `project-onboarding-v3-c34-7.mjs:576`. | Build. Refuse shell writes to both state paths. Treat a 0-byte legacy file as harmless. Admit `rm` of exactly that file as the repair (never fully blocking). |
| V2 | The agent accepts security findings itself, and the receipts have no decider field. | Confirmed. `security-triage-receipt.mjs` has no actor or by field. | Tile (who decides). |
| V3 | RED evidence is missing from the bundle. | Mostly refuted. The bundle's `local-raw/` holds every RED file and dispatch record, and the dispatch projection carries their digests (by design, ignored from Git). What is true: there is no readable test-first table, and dispatches without RED (3) are not named with a reason. | Build. Add a test-first table to the bundle README: RED per dispatch, and a reason where none exists. |
| V4 | 8 proof-wait retries, PowerShell grammar errors, the Bash detour, and the grammar is shown only after the first refusal. | The proof-wait order is in the `push-init.mjs` humanGate, but not in the skill reference or on the acceptance card. Bash on win32 without Bash stops since C75 E2. | Build: the proof-wait order in `push-approval.md` and on the acceptance signature card. Tile: the grammar at session start. |
| V5 | Three refusal counts (44/51/71) and two tool-call counts; the timeline's net time is far too low. | Plausible; three readers with three rules. | Tile (priority and scope). |
| V6 | An unnecessary PO question inside an approved ADR cost 15.6 h. | No rule covers it. `roles/elephant.md:331` only limits question UIs to binary gates. | Tile. |
| V7 | Windows parallel dispatch: 2 of 5 refused (`SDC WIN-AUTH-OPEN/CAS`), then a 249 s registry read. | Not reproducible here (no Windows). | Tile. |
| V9 | Open items are not in `backlog/`. | Confirmed cause: `finish-feature.mjs:846` writes the minor backlog items only when `backlog/items/` exists, and acceptance open items never go there. | Build. Create `backlog/items/` when it is missing, and write each acceptance open item (device or browser check, accepted security findings) as a backlog item. |
| V10 | ADR draft duplicates sit beside the numbered ADRs. | Confirmed in the project: `docs/adr/draft-*` stays beside `0001`–`0004` after materialisation. README port and test noise are product findings, not Pipeline findings. | Build. Materialisation retires the draft files it numbered. |
| V11 | The AI observation boundary is neither documented nor enforced. | Unclear what the PO means. | Tile. |
| V12 | Inconsistent read guards: `sed` is refused where `rg` is admitted on the same file, and native Read is refused although the message recommends it. | Plausible; needs reproduction. | Build with V4: one rule for reading outside the root, and a message that names only routes that work. |
| V13 | No progress or ETA. | The status line exists (070_10 tile), but there is no ETA. | Tile. |
| — | `GUARD-CROSS-REPO-MUTATION` on the runner's own scratchpad. | Confirmed by the report. | Tile. |
| — | `mkdir` for a scaffold is refused while the lifecycle is draft. | Confirmed by the report. | Tile. |
| — | The host commit did not land on Windows (`NATIVE-HOST-COMMIT-DRIFT`), so the main agent committed 4 dispatch results itself. | Platform issue; it was disclosed. | Taken up with V7. |

PO tiles on A1–A9 (2026-12-03): see `assumptions.md`. A8 becomes a package (rebuild the manifest after the push); A9 is deferred.

**PO tiles on section K (2026-12-03):**
- **V2:** the PO decides accepted security findings in the acceptance. The agent proposes the triage with its reasons; the accepted findings appear on the signed acceptance card; the receipt names the PO as the decider. No extra signature.
- **V6:** the Elephant decides detail questions that fall inside an approved ADR itself. It gives the reason in the record and names the decision in the status. It asks only when the question conflicts with the ADR or the scope.
- **V7:** a code analysis and fix of the Windows registry path (lock, retry, duration) and of the host-commit landing goes in C75. The proof comes from the next Windows greenfield run.
- **V5:** one counting rule for the close telemetry, `--run` and `--timeline`:
  - refusals counted as tool call plus result;
  - copies after a compaction de-duplicated;
  - turns split at autonomous stretches.
- **V4:** a compact grammar card in the bootstrap answer and in every Goldfish and Critic briefing.
- **V13:** the status line names the slices done and open, plus a rough remaining time marked as an estimate.
- **Scaffold before approval:** no scaffold before approval, but the refusal names the route (approve, then the vertical-slice Goldfish builds the scaffold).
- **Runner scratchpad:** stays REFUSED (the PO corrected the first answer). The refusal names `scratch/` in the repository as the route, and the skill says so in advance.
- **V11:** the AI observation boundary means the Pipeline's existing observation governance; a reference in the consumer architecture is enough.

**Packages (wave 7):**
- AA: V1.
- AB: V2, V9, and the proof-wait order on the acceptance card.
- AC: V10 and V11.
- AD: V3 and A8.
- AE: V12, the scratchpad admission and the scaffold message.
- AF: the grammar card, the proof-wait order in the skill, V6 and V13.
- AG: V5.
- AH: V7.
- AI and AJ: the audit-store fallback for further readers, and the post-push manifest revision with the test-first gaps at the close.

**Packages (wave 8, PO tiles 2026-12-03 evening; built autonomously, assumptions A10-A21 in `assumptions.md`):**
- AK2: the independent audit store as one machine-plane setting. It succeeds AK, which was cancelled as wrong-premise.
- AL: the registry closure walk is memoized per boundary.
- AM: a host commit that does not land names its cause and retries a locked index briefly.
- AN: inspect names an empty legacy State leftover with its one repair.
- AO: a product mkdir before the plan approval is refused with the approval route.

## Status

- **Built:** C75 chain `held-patches/c75-chain` with 70 patches (waves 1-8; build clone tip `8e3a0b448`).
  - Rehearsed clean: all 70 patches apply and 10 of 10 end-state checks pass on the applied rehearsal tree.
  - Integration on the build clone: 39 touched suites green after one kernel-closure fix; full `guard-lifecycle-ready` 471 pass, 0 fail, 3 skipped.
- **Applied 2026-12-04:** the PO applied the chain, and post-sitting is 10 of 10 on the main tree. The PO squashed the unpushed range to `80cc5ca34`; it is stamped as `fc1cf868b`, installed, and pushed to `origin` with a signature. The assumptions A10-A21 in `assumptions.md` are open for the PO's review.
- **Open:**
  - Full Verify after install (running on `fc1cf868b`).
  - GitHub `cross-platform-smoke` run 47277616013: Ubuntu green; Windows and macOS red at new, previously hidden steps (CI-4, CI-5 in the C76 intake).
  - Critic (paused).
  - PO acceptance.
  - Windows proof of AH, AL and AM (next Windows greenfield run).
  - Follow-ups:
    - a mkdir of a protected test path under the protected-test-path rules;
    - the PowerShell `md`/`mkdir` aliases;
    - the stop notice printing the drift cause.
