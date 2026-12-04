# Project state — Agent-Pipeline

Current runner-neutral handover ([calibration](../project/pipeline.json)) and
open/next authority. [Previous state](../specs/sprint-alfred-epic/plans/state-archive-before-pc-transfer-2026-10-25.md)
is historical (superseded goals and counts).

## Archived history

| Date range | Summary | Archive |
|---|---|---|
| 2026-11-27 | Candidates 67 to 67F (2026-11-27): the C67, C67B to C67F held chains, their rehearsals, the two C67 Full Verify runs and the C67 PO tiles; superseded by candidate 68. | [docs/state-archive/2026-11-28--candidate-history-c67-to-c67f.md](state-archive/2026-11-28--candidate-history-c67-to-c67f.md) |
| 2026-11-21 to 2026-11-26 | Candidates 51 to 66x (2026-11-22 to 2026-11-26): the C65 release-candidate paragraph with its verified counts, the C66x and C66 held chains, the C66 disk cleanup, the T7 reader round 20261125a and its first correction batch, and the earlier C33 milestone pointers; superseded by candidate 67 and ADR-0118 to ADR-0125. | [docs/state-archive/2026-11-27--candidates-65-to-66x.md](state-archive/2026-11-27--candidates-65-to-66x.md) |
| 2026-11-21 | Candidate history 15c to 33 and the ADR-0085 to ADR-0103 acceptance notes; superseded by the candidate 33 handover and the ADRs themselves. | [docs/state-archive/2026-11-21--active-goal-and-matrix.md](state-archive/2026-11-21--active-goal-and-matrix.md) |
| 2026-10-25 | 2026-10-25 PC-transfer handover: portable package and replay instructions, portability audit pointers, the five numbered re-entry items (G8/finalizer, AGY original return, original controller baseline, G33 recovery); superseded by candidates 13 to 30i. | [docs/state-archive/2026-11-17--pc-transfer-unfinished-work.md](state-archive/2026-11-17--pc-transfer-unfinished-work.md) |
| 2026-11-15 | Matrix status history 2026-10-26 to 2026-11-01: amendment-by-amendment stage movements, candidate stamps and held-bundle status of the 0.7.0 matrix before candidate 15c; superseded by the current matrix document and candidates 15c to 29e. | [docs/state-archive/2026-11-15--matrix-status-history.md](state-archive/2026-11-15--matrix-status-history.md) |
| 2026-11-08 | 2026-10-25 transfer-era qualification snapshot (AC168, G24/R3/G27, G9a, Critic preparation, Phoenix entry, Verify checkout, READY guard, dispatch helper); superseded by candidates 13 to 20b. | [docs/state-archive/2026-11-08--committed-source-and-actual-qualification.md](state-archive/2026-11-08--committed-source-and-actual-qualification.md) |
| 2026-11-02 | WSL PC autonomous round 2026-10-26: held kernel patches for sitting C29 committed, Q22 dispatch lock blocker resolved under D159, report 05 triaged, decisions D160-D162 taken; closed history, superseded by candidates 13 to 17. | [docs/state-archive/2026-11-02--wsl-pc-autonomous-round-2026-10-26-po-away.md](state-archive/2026-11-02--wsl-pc-autonomous-round-2026-10-26-po-away.md) |
| 2026-10-26 | WSL PC re-entry 2026-10-26: two metadata-only commits from the original machine (64dbc35d0, 6f089c41b) to merge normally, never reset; P1 item push-approval-record-always-trails-the-signed-commit (AC-37) documented not fixed; one-time operator push exception not approved; chat:member-source-drift cleared by the sanctioned move-aside after PO confirmed workers stopped. | [docs/state-archive/2026-10-31--off-machine-follow-up-wsl-pc-re-entry-2026-10-26.md](state-archive/2026-10-31--off-machine-follow-up-wsl-pc-re-entry-2026-10-26.md) |

**Release state:** version `0.6.3` · tag `v0.6.3` · commit `bca8f61571f8f6ce9bdae740bc1ecb11ca6dba6d` · tree `6821503f8f4fd72ed31459cb843d97bf8bfaa049` · status `published`

## Active goal

**START HERE (2026-11-28, Claude Code on the WSL PC): C68 applied, stamped (`2cf5d05e8`), pushed to `upstream/feat/sprint-alfred` and installed. The PO runs greenfield tests on the other PC; the Elephant runs the C68 Full Verify and the 0.7.0 release preparation autonomously (below).**

**Candidate 69 (2026-11-28), applied by the PO (derived-files commit `0b185d3c0`) and stamped (`f185ce4a7`, `0.7.0+<runner>.20261128172012.0b185d3`); install is the PO's step; next: the disk compaction pause, then [C70](../specs/sprint-alfred-epic/plans/c70/intake.md) on this HEAD. It carries 68B (and so 68A) and supersedes both unapplied scripts:** chain `specs/sprint-alfred-epic/evidence/held-patches/c69-chain/po-apply-0.7-candidate69.sh`, 29 commits (growing: I8, I9 next) on `a7d701955` (the five 68B commits first, each skipped if already applied by subject) plus the derived-files commit; commits 22 and 25 add and correct the addenda of ADR-0016, ADR-0043 and ADR-0057. **C69 Full Verify** (21-commit chain, rehearsed tree): 1244 steps, 4 red. Three came from the chain itself and are fixed in commits 23-24, green alone on the rehearsal: the ADR-0009 sidecar digest stale after its addendum (`architecture-entry-readiness-tests`, brownfield entry pin) and the generated architecture overview (`module-inventory-tests`). `security-scan` was the verify clone's two-remote setup (`remote-ambiguous`, see `docs/operating-tools.md` on the Full Verify clone); clean with one remote. The ADR-0009 fix recomputes the digest of an *accepted* decision sidecar by hand (`create-adr.mjs --refresh` covers proposals only); the old digest also stands in `project/architecture-decisions.compiled.json`, an `inventory-only` summary that has not been recompiled since 2026-11-22 (a recompile changes about 800 lines, left out of C69). **C69 Full Verify of the 25-commit chain** (rehearsed tree `feaecaa1b`, clone outside the repository with one `upstream` remote via `scripts/clone-slice/mk-fv-clone.mjs`): 1244 of 1244 steps green, 0 red, exit 0, 2438 s. Batch review and PO acceptance are pending. Beyond 68B it carries:
- R1 CHANGELOG `[Unreleased]` and release-notes draft through C68; the old 0.5.x entry names the PO by role (tile 4); a stale script path dropped.
- I1 last-segment `ownedPaths` wildcard in the Critic split and fitness readers, `slice-queue add` skips done slices in the serial depth; I2/I2B `check-doc-reconciliation` bounded output and full report.
- I4 a narrow historical unsigned exception kind for the invariant rewrite of `module-slice-proposal-tests` in `ba1ee7a33` (tile 1).
- R3A/R3B dated `## Addendum 2026-11-28 (0.7.0 reconciliation)` in 31 ADRs (0002 to 0079; 0036 and 0078 marked superseded), index status column, vendored copies regenerated (tile 2). Open for the PO, each with an addendum that records only what was found and names the question: ADR-0016 and ADR-0006 (no record of the bundled 2026-08-31 hosting and pricing review, no home for the GH-T1..T7 triggers), ADR-0043 (runner suffix in sprint branch names), ADR-0057 (runner-identity row), ADR-0077 (does the push reader resolve an older per-destination record). ADR-0081 review corrected, no change.
- I3/I3B routine-repair kind `stale-record-aside` with its exact guard-catalogue shape (tile 3); I5 the push guard's missing-ledger refusal names the fresh signing ceremony; `dispatch-record-liveness.mjs` is a public library contract.
- **Register entries (PO tiles, 2026-11-28, all recommended options):** (1) the append-only violation at `ba1ee7a33` is admitted by a narrow, historical, unsigned exception kind bound to that one commit and both registry digests, never by widening an existing kind; (2) every ADR correction found by the 0.7.0 review lands in C69 before the freeze, as dated addenda that keep the original decision readable, with superseded notes; the doc-reconciliation record entry is written for the frozen candidate only; (3) stale owner-less open dispatch records get a sanctioned retire route in the closed routine-repair list (moved aside with a ledger line, never deleted); (4) the GitHub handle in the published 0.5.x CHANGELOG entry is replaced by the neutral role. **Second round (PO tiles, 2026-11-28, open ADR questions):** (5) ADR-0016 and ADR-0006: the bundled 2026-08-31 re-review and the GH-T1..T7 trigger observation are dropped; both decisions stand without a review date (PO chose this over re-scheduling); (6) ADR-0043: the `-<runner>` branch suffix is mandatory only when two candidate runners build the same Sprint; single-runner Sprints such as Alfred use `feat/sprint-<slug>`; (7) ADR-0057: the runner-identity row is closed (backlog item of 2026-08-06); the two mechanical Follow-up checks stay open in a new backlog item for after 0.7.0; (8) ADR-0077 D2 (push reader resolves an older per-destination approval) gets a test before the freeze; a red test becomes a C69 fix.
- **29 commits (2026-11-28, later):** commit 26 settles the second-round tiles (5)-(7) in the ADR-0006/0016/0043/0057 addenda plus a deferred backlog item; commits 27-28 build tile (8): `withPushApprovalForDestination` in `critical-action-authorization.mjs` and every push-time reader through it (signature, chat, main-publication and branch guard routes, checkpoint lane, the generated pre-push hook, `push-init.mjs`); commit 29 the ADR-0077 addendum (D2 built, D4 holds, D5 no longer applies). Rehearsal `c69-reh6` exit 0 with registration and case completion green. Commits 30-31 (I9 scratch cleaner keeps borrowed object stores, I8 commit-msg hook suite removes its fixtures) followed; the chain was re-exported from the rebuilt integration clone (31 commits, every file name new). **C69 Full Verify of the 31-commit chain** (rehearsed tree `c69-reh7` HEAD `4b63ea308`, clone `fvc/c69d` outside the repository): 1244 of 1244 steps green, 0 red, exit 0, 2742 s; post-sitting 10 of 10. Handed to the PO for apply; batch review and PO acceptance are pending. Next candidate: [C70 intake](../specs/sprint-alfred-epic/plans/c70/intake.md) on the real HEAD after the apply (PO tile 2026-11-28).
- **Disk incident (2026-11-28):** the 16 GB `/tmp` tmpfs filled up, about 13.6 GB of it leftover `commit-msg-hook-*` repositories of `commit-msg-hook-install.test.mjs` (`freshRepo` never removes its `mkdtempSync` directories; about 1 GB per run) -> slice I8. On the PO's request `clean-test-leftovers.mjs --apply` (1.7 GB) and `clean-repo-scratch.mjs apply --keep-days 0.12` (48 clones, 20 GB) ran; the second removed a rehearsal clone whose object store the integration clone borrowed through `objects/info/alternates`, which broke the integration clone (nothing durable lost: the chain is committed; rebuilt as `scratch/agent-out/c69c-int` from the 29 committed steps) -> slice I9: the scratch cleaner keeps every directory a kept clone's alternates point into. The WSL disk image on C: shrinks only after a compaction or `wsl --manage <distro> --set-sparse true` (PO step).
- After the apply: stamp, PO install, then in the 68A consumer a hook refresh and `--resume-lifecycle-id`; then `routine-repair.mjs run stale-record-aside --older-than-days 30 --no-goldfish-running` on this checkout (73 October records), the SemVer freeze, the reconciliation record entry and T7 round two.

**Candidate 70 (2026-11-28, building):** [intake](../specs/sprint-alfred-epic/plans/c70/intake.md), designs and slices in `plans/c70/`, held patches `evidence/held-patches/c70-*`, integrated in an ignored clone (post-sitting 10 of 10 per wave). Landed: A/A3, B, C, D, E, G/J/L (`land-wave.mjs`), H/H2 (Verify refuses a secret where the close scan stops), I/I2, K/M (`critic-round prepare|close`), the ADR-0056 T1 addendum. Open: export, rehearsal, Full Verify, the T1 build slices (protected route), the rest of the intake; batch review and PO acceptance pending.
- **Register entry (PO tile, 2026-11-28, T1):** acceptance and the close's own delivery push become ONE signature on the accepted candidate (`signature` mode, closed follow-up rule); the ceremony makes the PO actively test and release first. Recorded in the candidate-70 addendum of [ADR-0056](adr/0056-push-approval-mode.md).
- **Candidate 71 register entries (PO tiles, 2026-11-29):** [six entries](../specs/sprint-alfred-epic/plans/c71/register-entries-2026-11-29.md), ADR-0127 + addendum, ADR-0105 addendum.
- **Greenfield blocker 2026-11-28:** the C68 build refuses the close commit (`audit-bundles/` counted as product); fixed in C69 (`c86980bab`), which reaches the other PC only after a C69 push and install. PO 2026-11-28: no C69 push; the next greenfield test runs on this PC on C70. PO goal: build every C69/C70 point into one apply script, without Full Verify or Critic. Codex sandbox: `specs/sprint-alfred-epic/plans/c70/codex-sandbox-measurement-2026-11-28.md` (fix slices Q, Q2, R). C70 applied 2026-11-29, stamped `20261129063648.ffc9aa1`; next: PO install, C70 greenfield test here (unproven: X hook time, Z transcript shapes, Windows, live ceremony; no FV/Critic). C71 = Claude Windows report triage `plans/c71/claude-windows-greenfield-070-12-triage-2026-11-29.md`, PO tiles W1/W3/W9/W10 there.

**Candidate 68B hotfix (superseded by the C69 chain above, never applied):** chain `specs/sprint-alfred-epic/evidence/held-patches/c68b-chain/po-apply-0.7-candidate68b.sh` (5 commits plus derived files). Beyond 68A it fixes the C68 Full Verify reds: (P0) the Codex greenfield scaffold commit was refused at commit time (`.codex/config.toml` and five agent files, now exempt from a list pinned to `runtime-projection-v3-owned-keys.json`); the reference-path, VCR01, gitleaks and proof-gate pins follow the new code; and C68 D1 X4's "already recorded" answer of `approve-push` no longer stands when the external push ledger lacks the proof (a half-written approval answered exit 0; push-side guard already refused it). Open, PO tile: `verify-suite-append-history-check` VSA-PRIOR-ENTRY-CHANGED at `ba1ee7a33` (an in-place rewrite of the `module-slice-proposal-tests` invariant text in the Elephant's C68 integration commit).

68A detail: an existing Antigravity Windows consumer on C68 passed all 17 close stages, then its final close commit was refused (GIT-03-STAGE0-EXCEEDS-BOUND): the commit-time stage-0 check counted the close's own `audit-bundles/<feature>/` (38 files) as product files, and a repeated `finish-feature` run did not discard its own `evidence/security-latest*.json` leftovers. After the 68B apply: stamp, install, then in the consumer a hook refresh and `--resume-lifecycle-id`.

**C68 Full Verify:** 1244 steps, 9 red, 8 red alone too; `codex-onboarding-capabilities-tests` is load (green alone); seven fixed in 68B, the append-history red in C69 (I4). C69 doc reconciliation over 0.6.3..C69 reported 77 ADRs; review tables `specs/sprint-alfred-epic/plans/c69/adr-reconciliation-review-{0001-0045,0046-0082}.md` (carried in the chain): 42 no change, 27 amend, 3 superseded, 5 unclear.

**PO test result 2026-11-27 (Antigravity, Windows consumer, C67C installed):** three P0 (worktree `.git` pointer breaks the hard-enforcement observation; private-root ACL on every new worktree; MAX_PATH on `git worktree add`) and three P1 (mini in chat mode; stale Critic task id from a closed feature; Antigravity Critic envelope and split paths), checked against C67F in [the C68 findings file](../specs/sprint-alfred-epic/plans/c68/agy-windows-consumer-findings-2026-11-27.md); input to C68. PO tiles: all six in C68; the Pipeline hardens a worktree it created itself (ADR); `core.longpaths` set at onboarding on win32; mini gets a chat route and the profile change after `reopen-design` is allowed. Second report, same day: finding 7 (P0), Critic admit cannot find the course of an older, pushed feature whose history registers a legacy `candidate-evidence` path outside `evidence/` (`CCA-REGISTRATION-SHAPE` swallowed by the course reader); PO tile: also in C68, no hotfix.

**C68 build and greenfield reports (2026-11-27, later):**
- Slices landed: S7 (`a08fd2aef`) and S1 private root through the Git common directory (`f7614316c`, orchestrator-attested); S1b follow-ups listed in the S1 notes.
- Greenfield reports of the three runners are recorded as C68 input:
  - [Claude R1-R14](../specs/sprint-alfred-epic/plans/c68/claude-greenfield-report-2026-11-27.md)
  - [Antigravity A1-A24](../specs/sprint-alfred-epic/plans/c68/agy-greenfield-report-2026-11-27.md)
  - [Codex X1-X16](../specs/sprint-alfred-epic/plans/c68/codex-greenfield-report-2026-11-27.md)
  - [Consumer VEP-DRIFT](../specs/sprint-alfred-epic/plans/c68/consumer-verify-drift-2026-11-27.md)
- [Measured net time per phase](../specs/sprint-alfred-epic/plans/c68/runner-timing-2026-11-27.md): active Claude 270.5, Codex 150.1, Antigravity 243.5 min; 2.9x, 8x and 12.5x of the native runs (`scripts/runner-phase-timing.mjs`).
- PO tiles:
  - All new findings go into C68, bugs first. OS sandbox (A6), event stream (X6) and effort profile (X7) get an ADR draft only and are built in C69.
  - A new `browser-verifier` role (ADR).
  - **Two signatures at the end:** the Critic disposition is named in the acceptance signature, and the separate acknowledgement and ADR-0123's fold are superseded (register entry and ADR in C68). The root cause is fixed on top: the Antigravity child is bound by the host-observed id, and the Codex/WSL native Critic route is reproduced and fixed ([decision](../specs/sprint-alfred-epic/plans/c68/third-signature-at-close-2026-11-27.md)).
- Build plan: [nine bundles in four waves](../specs/sprint-alfred-epic/plans/c68/build-plan.md). Wave 1 landed by its own host commits: D1 close and signatures (`75eeb977f`), D2 guards and shell grammar (`3d76b319f`), D3 Windows and onboarding (`ac465f2fc`, F2 stopped on a missing worktree binding and moved to D9). The integration clone has S7, S1 and D1 to D3.
- Codex sandbox route on WSL, [root causes measured](../specs/sprint-alfred-epic/plans/c68/codex-wsl-critic-route-root-cause-2026-11-27.md). The first claim was that the loader path explains all three roles; that was too broad and is corrected there.
  - Cause 1: the preflight payload has no writable temp directory, so Codex's state DB migration fails in the sandbox. That alone keeps the intermediate route unselectable. A one-line fix measured `eligibility intermediate, ok` on a scratch copy.
  - Causes 2 and 3 only hit the strong level: dynamically linked programs do not start, and Node's stream output is discarded under the restricted network.
  - Built in D4. **Register entry (EL-04):** the strong state reads the platform runtime through Codex's own `minimal` entry ([ADR draft](adr/draft-codex-strong-sandbox-runtime.md), numbered at acceptance).
- Wave 2 landed through the recovery route: D4 `c79d9cbee`, D5 `2587d63ea`, D6 `149dcdb6d`. Every check ran on its bundle only.
- **Register entry (PO tile, 2026-11-27):** D6 found that D2's commit-time stage-0 bound (ADR-0101) refuses a consumer's documented scaffold commit. Decision: the commit-time check alone exempts Pipeline-generated governance files (AGENTS.md, CLAUDE.md, GEMINI.md, `architecture/**`, `.gitignore`, `.gitattributes`). Product code stays bounded, and the Edit tripwire is unchanged. It is built in bundle D11 of wave 3, which runs with D8 and D9.
- Wave 3 landed: D11 `bf8427b47`, D8 `4fc5eccad`, D9 `784152b14`.
- **Register entry, refining the stage-0 tile above (PO tile, 2026-11-27):** the commit-time exemption covers exactly the onboarding scaffold set, read from the onboarding's own constants. A greenfield onboarding writes more than the first list held: `pipeline.user.yaml`, `project/consumer-verify.mjs`, `README.md`, `VERSION`, ... It is built in D12 with a real-onboarding pin.
- Wave 4 ran D10, D12 and D13 in parallel. All three have landed: D12 `018042ec5`, D10 `78d1ae3fd`, D13 `029f3659c`.
- Open from wave 4:
  - Module split step A: the map matcher needs a last-segment wildcard first.
  - The `browser-verifier` Codex agent is not built: no Codex sandbox limits writes to one path.
  - F2(a) is partial.
- The new contract-bypass ratchet is red on the integrated tree. Wave 4 added 8 edges: 1 production edge and 7 from test files.
  - This waits on a PO tile: do test imports count, given ADR-0109? It comes together with the question of re-recording the baseline after the module split.
- **Register entries (PO tiles, 2026-11-27, wave-5 scope):**
  - **Ratchet:** only production imports can trip `contract-bypass-growth`. Test-file imports stay report-only, in line with ADR-0109. The one production edge (Antigravity guard to the footer helper) goes through a contract. The baseline is re-recorded without tests.
  - **Module split:** after the `pipeline-core-lib` split, the baseline is recorded once for the new module ids through the sanctioned route. That is a first record, not a raise.
  - **`browser-verifier` on Codex:** it gets a custom agent with a workspace-write sandbox. On Codex the report-only write is held by the role contract only, not by a per-call guard. That is weaker than Claude and Antigravity, and must be said so wherever the role is described.
  - **F2(a):** build the child-to-dispatch binding now, without a real Windows measurement. An unbound child still writes nothing, and rework after the first real Antigravity run is expected.
- **Register entry (PO tile, 2026-11-27, after D14):** the split of `pipeline-core-lib` is deferred to the next version. D14 measured that all ten domain prefixes and the residue form one import cycle. A split without moving files is therefore not acyclic, and ADR-0107 Decision 3 excludes moves. ADR draft: `docs/adr/draft-library-domain-modules-after-breaking-the-import-cycles.md`. Until then the production-only ratchet guards the coupling. The re-record tile above moves with the split.
- **Register entry (PO tile, 2026-11-27, after the runner timing benchmark):** two more items are built in C68, as wave 7, before the export. They come from the per-phase comparison in `specs/sprint-alfred-epic/plans/c68/runner-timing-2026-11-27.md` (follow-up section). The Elephant builds them autonomously.
  - **(T1) Slice planning:**
    - slices that share a written file are bundled into one slice;
    - the plan's serial depth is shown before the first dispatch, and capped.
  - **(T2) Design size budget:** the budget scales with the feature's complexity. It is never a fixed cap: a banking CRM must still be able to carry a comprehensive PRD and Spec per phase.
    - PO wording: "die Größe [muss] auch von der Komplexität abhängig sein dürfen und müssen".
    - The greenfield happy paths are only tests, not the measure of a normal size.
- Wave 5 landed: D14 `5413d3602` (production-only ratchet, footer contract, map wildcard) and D15 `ad28e74d2` (Codex `browser-verifier` agent with workspace-write, the F2(a) binding).
- Wave 6 landed: D16 `c07229430` (kernel closure). Wave 7 landed: D17 `729a2f0de` (slice bundling, serial depth, cap 3) and D18 `30e231f79` (complexity-scaled design size budget, advisory at `present-plan`).
  - **Candidate 68 exported and rehearsed (2026-11-28):**
    - Chain: `specs/sprint-alfred-epic/evidence/held-patches/c68-chain/po-apply-0.7-candidate68.sh`, 14 commits on base `ebb8a0be1` plus the derived-files commit.
    - The rehearsal in a fresh clone of `a12571f47` exited 0, with 1242 suites registered and 393 case-completion entries.
    - Sweeps on the applied tree green (detail in git history of this file).
    - Applied 2026-11-28, stamped `2cf5d05e8`. **Publication:** refs/heads/feat/sprint-alfred on remote upstream holds 2cf5d05e8344, read back 2026-11-28T07:11:17.112Z (confirmed).
    - Installed by the PO 2026-11-28. Pending: Full Verify reds (above), greenfield timing runs, batch Critic review (suspended for Alfred), PO acceptance.
  - Known pre-existing red, independent of C68: `pins/revised-native-design-cannot-reach-a-new-advisor-course` case (iii), `SDC-AUTHORITY-UNAVAILABLE`, which fails identically on the pre-C68 HEAD.
  - Open: the native Antigravity `invoke_subagent` route arms no operation (D15, item e).
**C72-C74 (2026-11-30):** C72/72b ([ledger](../specs/sprint-alfred-epic/plans/c72/decision-ledger.md)) and C73 stamped (`3bbc403cb`); C73b applied (`fe7bfcd77`); C74 applied by the PO 2026-12-01 (15 patches plus two derived-file commits, head `2dc3985de`) and stamped in the commit right after this docs commit. Detail: [handover to the second PC](../specs/sprint-alfred-epic/plans/c74/handover-second-pc-2026-11-30.md). C74 FV: 10 red, 7 alone (C75 intake F). **C75:** [intake](../specs/sprint-alfred-epic/plans/c75/intake.md), chain `held-patches/c75-chain` (70 patches, A10-A21) applied 2026-12-04, squashed by the PO (`80cc5ca34`), stamped `fc1cf868b`, installed, pushed; CI: Ubuntu green, Win/macOS red; FV 12 red. **C76:** [intake](../specs/sprint-alfred-epic/plans/c76/intake.md), chain `held-patches/c76-chain` (12 patches) rehearsed, awaits PO apply; [handover](../specs/sprint-alfred-epic/plans/c76/handover-next-runner-2026-12-04.md); Critic paused; register (PO tiles 2026-12-01): T-LAT bound readiness receipt (ADR-0127 addendum written, build next); T-S1b no (ADR-0119 D4 stands); T-S7 derived wave status also promotes dependents (ADR addendum); T-CI1 rg-less read fallback follows no links (as rg).
**0.7.0 release qualification, still open** (sequence: [C65 handover §4](../specs/sprint-alfred-epic/plans/c65/pc-transfer-handover-claude-code-2026-11-23.md)):
- T7 reader course `t7-release-070`: round one (`20261125a`, 83 findings) has its first correction batch. PO tiles 2026-11-27 ([course decision](../specs/sprint-alfred-epic/evidence/reader-review/course-decision-2026-11-27.md)): finding 60 fixed in the generator in C68; declines 7, 14, 23, 37, 39, 59 adjudicated; finding 80 Usage before Flow (already in place from batch one); carried 41/57/64 resolved before the course; 67/76 owner-accepted. Mapping against batch one (in that decision file): 70 changed as asked, 6 declined, 3 untouched and decided, 4 partial (8, 16, 50, 74). PO tiles on the partials: 8 shrink (pin follows), 16 shrink, 50 accepted, 74 move. Correction batch two built as held chain C67F (`specs/sprint-alfred-epic/evidence/held-patches/c67f-chain/po-apply-0.7-candidate67f.sh`, one docs commit plus the derived-files commit; SETUP step 0 now holds the full consent copy and the anchor `agy-managed-plugin-directory`, the kickoff contract lives in `docs/onboarding-recovery.md`); rehearsal on `78b69c174` exit 0, `post-sitting-checks` 9 of 10, agy pin 19/19, install-agy, language canon, vendored canon, reader course budget and three doc pins green; applied by the PO (`ecc5fba92`, derived `f9a5046d3`), stamped `0.7.0+<runner>.20261127122939.f9a5046`. Remaining for T7: finding 60 in C68, then round two on the frozen candidate (few commits; budget 32, 14 used after C67E by a hand path count; recount with the checker's lists). Round two runs on the frozen candidate with no derived refresh after it. Every derived-files commit touches a Reader input and counts in the correction batch.
- SemVer `0.7.0` freeze, CHANGELOG `[0.7.0]` (the `[Unreleased]` section stops at C65 and one C66 entry) and the release notes (draft of 2026-10-25), then the final candidate-bound Full Verify and security scan, Critic / ADR-0110 disposition, GS-16/GS-17 close acknowledgement, signed PO acceptance and promotion.
- Read-only checks on `16fe9dca0` (2026-11-27): security scan CLEAN (semgrep 15 files partly parsed, warning only), close security completeness admitted with that warning, `post-sitting-checks` 9 of 10 (`consumer-safe-paths`, C68), `arch-release-numbers` 0/0, private identifiers ok, manifest valid, CLAUDE.md 56/200, spec retention valid.
- Pending PO window: compact the WSL `ext4.vhdx` (`wsl --shutdown`) to return the C66 cleanup space to C:.

## Next action

**Lifecycle phase:** feature `sprint-alfred-epic` · phase `implementation`

<!-- pipeline:next-action:begin -->
The plan is approved and the feature is in implementation. Proceed with the
approved implementation packages. A correction of the approved Spec goes
through a Spec addendum; the design is reopened only by the PO, through
`pipeline-state reopen-design --by <name>` in the PO's own terminal.
<!-- pipeline:next-action:end -->

Continue the approved implementation of the active feature.

## Authority and isolation

[D143–D157](../specs/sprint-alfred-epic/plans/po-decisions-2026-10-25-fix-wave.md)
record PO decisions. Method-only workers and checked integration are authorized;
no native model/dispatch/budget attestation follows. PRD/Spec are unchanged.
Public tests use unique owned `/tmp` children; private synthetic tests require
the separately Source-validated private parent. Recreate prerequisites on the
new host through the appropriate operator route.

Live handles, signing keys, real stores and private cleanup pointers are not
portable. Unknown-live AGY/G8 fixtures remain on the original machine; do not
delete without settlement and ownership evidence. Earlier account-namespace
test effects remain unknown:historical metadata audit220unattributed entries,
contentRead=false,cleanupPermission=false. Do not inspect keys/anchors or claim
clean Git proves private-profile cleanup. Live-edit/overlap captures remain
excluded as passes.

Feature remains active in implementation. Push preparation follows after all
handover writes are committed; no new candidate-bound signature is claimed
here. Read actual local/remote Git OIDs on the next machine rather than
inferring a completed transfer from this plan.

Retained Sentinel Epic authority (`governance/spec-retention.json`, archive
`docs/spec-archive/2026-07-20-sentinel-recovery/`):
[PRD](../specs/2026-07-19-sprint-sentinel-epic/prd_sentinel-epic.md),
[Spec](../specs/2026-07-19-sprint-sentinel-epic/spec.md),
[acceptance matrix](../specs/2026-07-19-sprint-sentinel-epic/backlog-acceptance-matrix.md),
[reconciliation design](../specs/2026-07-19-sprint-sentinel-epic/public-private-reconciliation-design.md),
[recovery](../specs/2026-07-19-sprint-sentinel-epic/RECOVERY.md),
[platform support](../specs/2026-07-19-sprint-sentinel-epic/platform-support-contract.md),
[Windows blockers](../specs/2026-07-19-sprint-sentinel-epic/windows-blockers-scope.md).
