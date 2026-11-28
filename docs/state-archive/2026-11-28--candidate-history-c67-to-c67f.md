# Handover archive -- Candidate history C67 to C67F

> Rotated from `docs/state.md` on 2026-11-28 by `plugins/pipeline-core/scripts/handover-rotate.mjs` (ADR-0066).
> Section(s) archived: Candidate history C67 to C67F.
> Summary: Candidates 67 to 67F (2026-11-27): the C67, C67B to C67F held chains, their rehearsals, the two C67 Full Verify runs and the C67 PO tiles; superseded by candidate 68.
> Append-only once written; never edited by hand.
> Content below is byte-for-byte identical to its original `docs/state.md` text at the time of rotation.

## Candidate history C67 to C67F

**C67E held chain (2026-11-27): applied by the PO (`a93c574ee`, derived `bd2992b0a`), stamped `0.7.0+<runner>.20261127110657.bd2992b` (`c49a0b44c`):** `specs/sprint-alfred-epic/evidence/held-patches/c67e-chain/po-apply-0.7-candidate67e.sh`, one commit plus the derived-files commit. PO consumer report: `security-adapters/osv-scanner.mjs` spawned `scan source --format json` without `maxBuffer`, a report over 1 MiB died with ENOBUFS and the scan exited 2 (BLOCKING); now the same 64 MiB bound as semgrep (SEM-B) with pins OSV-B (a)/(b), both red without the fix ((b) reproduces the ENOBUFS). gitleaks writes its report to a file and is not affected. Rehearsal on `460fc51ec`: exit 0, registration 1237, case-completion 393, `post-sitting-checks` 9 of 10 (`consumer-safe-paths`), osv suite 13 of 13. Each derived-files commit touches a Reader input and counts in the T7 correction batch (13 of 32 used before this chain).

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

