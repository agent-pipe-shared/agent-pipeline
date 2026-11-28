# Project state — Agent-Pipeline

Current runner-neutral handover ([calibration](../project/pipeline.json)) and
open/next authority. [Previous state](../specs/sprint-alfred-epic/plans/state-archive-before-pc-transfer-2026-10-25.md)
is historical (superseded goals and counts).

## Archived history

| Date range | Summary | Archive |
|---|---|---|
| 2026-11-21 to 2026-11-26 | Candidates 51 to 66x (2026-11-22 to 2026-11-26): the C65 release-candidate paragraph with its verified counts, the C66x and C66 held chains, the C66 disk cleanup, the T7 reader round 20261125a and its first correction batch, and the earlier C33 milestone pointers; superseded by candidate 67 and ADR-0118 to ADR-0125. | [docs/state-archive/2026-11-27--candidates-65-to-66x.md](state-archive/2026-11-27--candidates-65-to-66x.md) |
| 2026-11-21 | Candidate history 15c to 33 and the ADR-0085 to ADR-0103 acceptance notes; superseded by the candidate 33 handover and the ADRs themselves. | [docs/state-archive/2026-11-21--active-goal-and-matrix.md](state-archive/2026-11-21--active-goal-and-matrix.md) |
| 2026-10-25 | 2026-10-25 PC-transfer handover: portable package and replay instructions, portability audit pointers, the five numbered re-entry items (G8/finalizer, AGY original return, original controller baseline, G33 recovery); superseded by candidates 13 to 30i. | [docs/state-archive/2026-11-17--pc-transfer-unfinished-work.md](state-archive/2026-11-17--pc-transfer-unfinished-work.md) |
| 2026-11-15 | Matrix status history 2026-10-26 to 2026-11-01: amendment-by-amendment stage movements, candidate stamps and held-bundle status of the 0.7.0 matrix before candidate 15c; superseded by the current matrix document and candidates 15c to 29e. | [docs/state-archive/2026-11-15--matrix-status-history.md](state-archive/2026-11-15--matrix-status-history.md) |
| 2026-11-08 | 2026-10-25 transfer-era qualification snapshot (AC168, G24/R3/G27, G9a, Critic preparation, Phoenix entry, Verify checkout, READY guard, dispatch helper); superseded by candidates 13 to 20b. | [docs/state-archive/2026-11-08--committed-source-and-actual-qualification.md](state-archive/2026-11-08--committed-source-and-actual-qualification.md) |
| 2026-11-02 | WSL PC autonomous round 2026-10-26: held kernel patches for sitting C29 committed, Q22 dispatch lock blocker resolved under D159, report 05 triaged, decisions D160-D162 taken; closed history, superseded by candidates 13 to 17. | [docs/state-archive/2026-11-02--wsl-pc-autonomous-round-2026-10-26-po-away.md](state-archive/2026-11-02--wsl-pc-autonomous-round-2026-10-26-po-away.md) |
| 2026-10-26 | WSL PC re-entry 2026-10-26: two metadata-only commits from the original machine (64dbc35d0, 6f089c41b) to merge normally, never reset; P1 item push-approval-record-always-trails-the-signed-commit (AC-37) documented not fixed; one-time operator push exception not approved; chat:member-source-drift cleared by the sanctioned move-aside after PO confirmed workers stopped. | [docs/state-archive/2026-10-31--off-machine-follow-up-wsl-pc-re-entry-2026-10-26.md](state-archive/2026-10-31--off-machine-follow-up-wsl-pc-re-entry-2026-10-26.md) |

**Release state:** version `0.6.3` · tag `v0.6.3` · commit `bca8f61571f8f6ce9bdae740bc1ecb11ca6dba6d` · tree `6821503f8f4fd72ed31459cb843d97bf8bfaa049` · status `published`

## Active goal

**START HERE (2026-11-27, Claude Code on the WSL PC): C67 to C67D applied and stamped (`0.7.0+<runner>.20261127101850.0260cc5`, `dedb61325`); the PO is testing this candidate (greenfield, existing C++ consumer: Critic round 3 of its feature close). C68 waits for those results. Independent release preparation runs meanwhile (below).**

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
  - Elephant integration on the integration clone:
    - kernel path, threat model, map contract and suite registration for the budget library;
    - draft admission of `design-size-budget.mjs` and of `--max-serial-depth`;
    - a bundle member names its slice in `module-dispatch-scope.mjs`;
    - the e2e `Design size` case;
    - `happy-path.md` trimmed under its 32768-byte bound. It was already over at the C68 base: 33993 bytes.
  - First sweep on the integration clone before wave 7: all 74 changed test files green.
  - **Candidate 68 exported and rehearsed (2026-11-28):**
    - Chain: `specs/sprint-alfred-epic/evidence/held-patches/c68-chain/po-apply-0.7-candidate68.sh`, 14 commits on base `ebb8a0be1` plus the derived-files commit.
    - The rehearsal in a fresh clone of `a12571f47` exited 0, with 1242 suites registered and 393 case-completion entries.
    - On the applied tree: `post-sitting-checks` 10 of 10 green, kernel closure green, capability-inventory pin green, boundary check 0 findings.
    - The second sweep, before the last fixes, had 3 reds, all fixed: the happy-path line-bound phrase, a stale architecture overview, and two inventory surfaces for `browser-verifier`.
    - The third sweep on the applied tree (`run-parallel`, 3 workers): 285 files, every changed test file, every pin, `guard-lifecycle-ready` and the design-approval e2e, all GREEN.
      - It includes `revised-native-design-cannot-reach-a-new-advisor-course`. That pin's case (iii) is red only under the single-file `test-in` helper, on the pre-C68 HEAD as well. It is an artefact of the test environment, not a product red.
    - Pending: the PO apply, then the stamp (Elephant), install (PO), Full Verify, the batch Critic review (suspended for Alfred) and PO acceptance.
  - Known pre-existing red, independent of C68: `pins/revised-native-design-cannot-reach-a-new-advisor-course` case (iii), `SDC-AUTHORITY-UNAVAILABLE`, which fails identically on the pre-C68 HEAD.
  - Open: the native Antigravity `invoke_subagent` route arms no operation (D15, item e).
  - Open: `critic-split.mjs` and the size-budget reader do not yet understand the wildcard.
- GMWKC01 follows in wave 6.
- The chain export stays held until the PO's further reports are in.

**C67E held chain (2026-11-27): applied by the PO (`a93c574ee`, derived `bd2992b0a`), stamped `0.7.0+<runner>.20261127110657.bd2992b` (`c49a0b44c`); install optional (PO):** `specs/sprint-alfred-epic/evidence/held-patches/c67e-chain/po-apply-0.7-candidate67e.sh`, one commit plus the derived-files commit. PO consumer report: `security-adapters/osv-scanner.mjs` spawned `scan source --format json` without `maxBuffer`, a report over 1 MiB died with ENOBUFS and the scan exited 2 (BLOCKING); now the same 64 MiB bound as semgrep (SEM-B) with pins OSV-B (a)/(b), both red without the fix ((b) reproduces the ENOBUFS). gitleaks writes its report to a file and is not affected. The derived-files commit also brings the Reader-input mirror back in line after the rotation `460fc51ec` (HEAD shows `reader-inputs` red until the apply). Rehearsal on `460fc51ec`: exit 0, registration 1237, case-completion 393, `post-sitting-checks` 9 of 10 (`consumer-safe-paths`), osv suite 13 of 13, security-scan suite and onboarding suite green in the clone. Not run: Full Verify, Critic (suspended). Each derived-files commit touches a Reader input and counts in the T7 correction batch (13 of 32 used before this chain).

**0.7.0 release qualification, still open** (sequence: [C65 handover §4](../specs/sprint-alfred-epic/plans/c65/pc-transfer-handover-claude-code-2026-11-23.md)):
- T7 reader course `t7-release-070`: round one (`20261125a`, 83 findings) has its first correction batch. PO tiles 2026-11-27 ([course decision](../specs/sprint-alfred-epic/evidence/reader-review/course-decision-2026-11-27.md)): finding 60 fixed in the generator in C68; declines 7, 14, 23, 37, 39, 59 adjudicated; finding 80 Usage before Flow (already in place from batch one); carried 41/57/64 resolved before the course; 67/76 owner-accepted. Mapping against batch one (in that decision file): 70 changed as asked, 6 declined, 3 untouched and decided, 4 partial (8, 16, 50, 74). PO tiles on the partials: 8 shrink (pin follows), 16 shrink, 50 accepted, 74 move. Correction batch two built as held chain C67F (`specs/sprint-alfred-epic/evidence/held-patches/c67f-chain/po-apply-0.7-candidate67f.sh`, one docs commit plus the derived-files commit; SETUP step 0 now holds the full consent copy and the anchor `agy-managed-plugin-directory`, the kickoff contract lives in `docs/onboarding-recovery.md`); rehearsal on `78b69c174` exit 0, `post-sitting-checks` 9 of 10, agy pin 19/19, install-agy, language canon, vendored canon, reader course budget and three doc pins green; applied by the PO (`ecc5fba92`, derived `f9a5046d3`), stamped `0.7.0+<runner>.20261127122939.f9a5046`. Remaining for T7: finding 60 in C68, then round two on the frozen candidate (few commits; budget 32, 14 used after C67E by a hand path count; recount with the checker's lists). Round two runs on the frozen candidate with no derived refresh after it.
- SemVer `0.7.0` freeze, CHANGELOG `[0.7.0]` (the `[Unreleased]` section stops at C65 and one C66 entry) and the release notes (draft of 2026-10-25), then the final candidate-bound Full Verify and security scan, Critic / ADR-0110 disposition, GS-16/GS-17 close acknowledgement, signed PO acceptance and promotion.
- Read-only checks on `16fe9dca0` (2026-11-27): security scan CLEAN (semgrep 15 files partly parsed, warning only), close security completeness admitted with that warning, `post-sitting-checks` 9 of 10 (`consumer-safe-paths`, C68), `arch-release-numbers` 0/0, private identifiers ok, manifest valid, CLAUDE.md 56/200, spec retention valid.
- Defect found at the 2026-11-27 rotation, for C68 with a pin: `handover-rotate.mjs` `buildArchivedHistorySection` keeps only table rows of the index section, so the `**Release state:**` line under the table was silently dropped from both files (restored by hand in the same commit).
- Pending PO window: compact the WSL `ext4.vhdx` (`wsl --shutdown`) to return the C66 cleanup space to C:.

**C67 held chain (2026-11-27): applied by the PO (`571c5bc78`); C67B applied (`070afa49a`), stamped `0.7.0+<runner>.20261127064307.070afa4` (`077edf958`); follow-ups C67C and C67D in item 10 to 12 below.**
- **C67B follow-up (TA2B, PO decision 1 below):** `specs/sprint-alfred-epic/evidence/held-patches/c67b-chain/po-apply-0.7-candidate67b.sh`, 4 commits plus the derived-files commit.
  - What: after a written Codex receipt, `installed-plugin-attestation-host.mjs write-local-from-codex-registry` writes one Pipeline-owned `rules/agent-pipeline.rules` under `$CODEX_HOME` (else `~/.codex`), atomically, rewritten at every attestation (a new stamped version always re-attests); one stderr line reports it; stdout result, schema and exit code unchanged; a rules failure never fails the receipt. Ten closed read-only verbs, each pattern ending at its verb. ADR-0125 amended 2026-11-27.
  - Proven: the attestation host suite 17 of 17 (IPH12 to IPH17 new; row bound to the previous inline policy through `--sync-augmentations`), inline-action 3 of 3, preflight 112 of 112; a generated file loads in the local `codex execpolicy check` (codex-cli 0.172.0): `pipeline-state inspect` is `allow`, `approve-push`, `heal`, `move-aside` and `inspect-enrollment-retirement` match no rule.
  - Rehearsal on `d607a56af`: exit 0, registration 1237, case-completion valid 393; on the applied tree GMWKC01 shows its 3 base violations, `post-sitting-checks` 9 of 10 (the same pre-existing `consumer-safe-paths-test`), boundary check 0 violations.
  - Not proven: that a live Codex session reads the user layer and matches the shell-wrapped argv; nothing removes the file at uninstall (`rm "${CODEX_HOME:-$HOME/.codex}/rules/agent-pipeline.rules"`).
- **Chain and rehearsal:** `specs/sprint-alfred-epic/evidence/held-patches/c67-chain/po-apply-0.7-candidate67.sh`, 20 commits on `390c4f822` (C66x as applied and installed).
  - The rehearsal on `e77a973bb` exited 0; suite registration is complete (1237), the case-completion registry is valid (393), and the derived files are refreshed in one follow-up commit.
  - All 28 changed suites are green, and their case-completion policy is accepted on the integrated clone.
  - Measured on the applied rehearsal tree:
    - The kernel closure (GMWKC01) shows exactly its 3 base violations. TN1B alone had raised it to 6, and TN1E restores the base.
    - `post-sitting-checks` passes 9 of 10. The red row, `consumer-safe-paths-test`, is pre-existing: it is equally red on the base, where `scripts/prepare-dispatch.mjs` names `harness/`.
    - The architecture boundary check passes with 0 violations (max file 1000 lines).
- **Contents:**
  - TS2: the signing sentence is repeated as the turn's final text, and a hook shows a pending signature's poNow. This addresses the PO finding of 2026-11-27 that signing output is swallowed in Claude. It is proven by unit cases only; whether the finding is gone is confirmed only after apply and install, in a live Claude signing step.
  - TI2: proof-wait lists the other open PO decisions, and `register --commit` gives the running-Goldfish notice.
  - TN2, TN1B and TN1E: settled registry members and records retire; the native terminal routes (cancel `--started`, take-over, recover apply) retire their own member in the same call. Covers T37/T31.
    - TN1E moves the cancel route's retire out of the kernel file into its two CLI callers.
    - Codex shares the code path but has no own fixture; the Antigravity leg is not built (TN1C).
  - TO1 and TO1W: the estimate floor and the start budget count the targeted checks. TO2 adds pins only: a continued child's later stops are finalized, so the briefed drop was refuted. TO3: a still-waiting answer names the latest recorded stop. Covers T38.
  - TC2 and TC2W: declared generated paths (ADR-0124).
  - TD: the close lists what is still unproven.
  - TJ3: the push log keeps the provenance of a carry.
  - T27: a dependency-ready hand-out.
  - TF1C: the partial-round flag.
  - TB2: the external-proof cause.
  - TF2W: the design signature carries the fallback acknowledgement.
  - T35: a read-only web-fetch carrier.
  - DPS: `guard-devplan-policy.mjs` split below its line bound, with the new kernel file named in the threat model.
  - Each slice's held patch and notes are in `specs/sprint-alfred-epic/evidence/held-patches/c67-*`.
- **Not built, each with a cause:**
  - TA2B: the Codex rules need the machine-local plugin root (resolved by PO decision 1: user layer; built as C67B above).
  - TN1C: the Antigravity terminal routes. The `agy-family-dispatch` reconcile admits a member release only from a terminal-observed journal row, which only the owning session writes (`AGY-AUTHORITY-CAS`, measured by probe).
  - TF3C, T14, T20 and T32: decided below (none needs a C67 change).
- **Pre-existing red, both measured equal on the base:**
  - GMWKC01: kernel closure, 3 violations.
  - `check-consumer-safe-paths.test.mjs`: AC-11, `prepare-dispatch.mjs` names `harness/`.
- **Not run:** Full Verify, Critic (suspended per PO 2026-11-16), stamp, install, PO acceptance.
- **PO decisions (tiles, 2026-11-27, after the apply):**
  1. TA2 rules placement: user layer (`~/.codex/rules`), written at every Codex install. TA2B is built now as a C67 follow-up held patch (its files are kernel paths), before the stamp.
  2. T35: accepted as Explore-equivalent; no revert.
  3. TF3C: left as is (the diagnostic runs its own suite once more).
  4. T14: dropped.
  5. T32: dropped (already in HEAD).
  6. T20: in C68 (durable testFirstBriefed marker; close list and Critic rubric; no new gate).
  7. Full Verify: only after the PO confirms the install, then run in parallel with the PO's greenfield test.
  8. TN1C: (b) for now the member stays armed until the heal's whole-registry move-aside; the owner-less terminal advance is designed with an ADR in C68.
  10. Full Verify on `99934e64a` (installed C67+C67B, 2026-11-27): 1239 steps, 9 red, each rerun alone and still red. One regression from C67: `native-goldfish-host-stop-pair-tests` NGSP2R (after TN1B a repeated `goldfish-host-commit-recover apply` with the same arguments answers `GHCR-NO-SOURCE` exit 2 instead of `already-recovered`; green on the TN2 slice clone, red from TN1B). Eight are red on the C66x base `390c4f822` too: `guard-maintenance-window-kernel-closure-tests`, `consumer-safe-paths-tests`, `start-skill-fits-the-reattach-window-tests` (18608 > 18500 chars), `pin-denial-names-a-diagnosis-it-refuses-tests` (DND006, new `post-compact-reground.mjs` entry), `pin-codex-bootstrap-in-the-typed-next-action-tests` (`design-course-coordinator.mjs` names the script), `generate-vendored-canon-tests` (two stale vendored docs), `codex-isolated-critic-protected-preimage-tests` (critic-review SKILL.md hash), `verify-case-completion-registry-tests` (VCR01 counts). PO tile: C67C fixes the regression in the product and the six small C66 reds; kernel closure and consumer-safe-paths stay for C68; then rehearsal, apply, second Full Verify. Landed: S1 recover repeat (c481bc308), S2 base reds (cce477cfb; the Critic-skill preimage digest lives in `codex-isolated-critic-protected-preimage.v1.json`, outside S2's scope, repinned by the Elephant in the chain). 11. Consumer finding (PO report 2026-11-27, existing C++ consumer repository, feature close): after a close attempt committed `project/pipeline-state.json` and `evidence/dispatch-record-*.json` (verify-evidence-producer needs a clean tree), `lib/critic-correction-input-bindings.mjs` classed them as source, the delta-round Critic refused on CR-01a contamination, and the feature cannot close without an override. Added to C67C as S3 (exclude both, investigate the carry-forward break of the close-attempt commit). The PO pauses greenfield tests until C67C is ready. 12. C67C built: chain `c67c-chain` (7 commits, 5f74650c0), rehearsal green, measurements and gaps in `specs/sprint-alfred-epic/plans/c67/c67c-build.md`. Applied by the PO (085ee31cb), stamped `0.7.0+<runner>.20261127085829.085ee31` (56b43d651); installed (PO, hooks refreshed); second Full Verify on b51377fbd: 1239 steps, 5 red: the two C68 reds plus three from C67C S3 (`pin-critic-course-consumer-chain-walk-tests` W9 SLICE 3 expected no round-1 bindings; `reference-path-tests`/`-check`: the carry names the consumer adapter path). C67D chain `c67d-chain` (2 commits, a8ba2540a) fixes both, rehearsal green, chain walk 30/30, reference path 13/13, carry 23/23 on the rehearsed tree; applied (0260cc5c7), stamped `0.7.0+<runner>.20261127101850.0260cc5`; install optional.
  9. Module boundaries (tile 2026-11-27, A+B in C68): measured on `99934e64a`, the boundary check passes (0 over-bound files, 0 exceptions, 0 lib-to-scripts/hooks edges), but `pipeline-core-lib` is one module holding 58.6 % of the hand-written source and 3383 imports bypass module contracts (report-only). C68 step A: split `pipeline-core-lib` in `architecture/map` into domain modules by file-name pattern (no file moves). Step B: a per-module contract-bypass count with a ratchet (may not grow), like the line bound. Step C (facades for the two or three most coupled modules) from C69, one slice per module.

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
