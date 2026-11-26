# C66 intermediate candidate (66x): PC transfer handover to the Antigravity session (2026-11-26)

Written by the Claude Code Elephant on the WSL laptop. Read it after `docs/state.md`. Paths are repo-relative.

## What 66x is

On 2026-11-26 evening the PO asked for an intermediate candidate, chosen by tile: "Chain + Apply + Push", and wait for TM2. 66x contains every C66 slice that was delivered and landed as a held patch by then. The remaining C66 scope is listed below. The PO rule for C66 still holds: "der ganze toil muss raus", so every T-item ships unless the PO decides otherwise by tile.

- **Chain:** `specs/sprint-alfred-epic/evidence/held-patches/c66x-chain/`, 44 commits, apply script `po-apply-0.7-candidate66x.sh`.
  - It is exported on the plugin base `1fe3aa636`, the state after the PO's C66 apply `6ddd3053e`..`f07ff2a4f`.
  - In order, it contains:
    1. the c66b follow-up (reader course listed as historical; reader-review preparation)
    2. the first C66 integration (WP-1/2/3/4/5/6/7/8/8B/9/12, M1, G1B, G1B2, CT, F23, CM, DR, CD1, CD3)
    3. ADR-0118 to ADR-0125
    4. the toil slices TK, TA1, TB, TH, FFS, TC1, TC1B, TL, TM, TG, TG2, TE1, TE2, TF1, TF1B, TJ2, TF2, TI, TF3B, TM2
  - One manual resolution was needed: the import line of TF1B in `finish-feature.mjs` after the FFS split.
  - Subjects are Conventional Commits made by `scripts/clone-slice/retitle-chain.mjs`; the tree is byte-identical to the build clone.
- **Per slice:** `specs/sprint-alfred-epic/evidence/held-patches/c66-<slice>.notes.md` says what was built, what was not, and what is unproven.
- **Scope source of truth:** `specs/sprint-alfred-epic/plans/c66-toil-sweep.md`, all T-items including package TN.

## Checks: what ran, what did not

- Every slice ran its targeted suites green in its own clone; the counts are in each notes file.
- The integrated build clone (all 44 commits) ran green:

  | suite | result |
  |---|---|
  | `finish-feature` | 145/145 |
  | `session-critic-finalizer` | 145/145 |
  | `critic-dispatch-preflight` | 137/137 |
  | `native-goldfish-host-finalizer` | 74/74 |
  | `native-goldfish-host-state` | 94/94 |
  | `dispatch-briefing` | 238/238 |

- **Rehearsal** of the apply script in a fresh clone of `fbf4a34a0`:
  - exit 0, all 44 commits applied, then the derived-file refresh commit
  - suite registration complete: 1237 registered, 0 unregistered
  - case-completion registry valid: 393 entries
  - The apply's own refresh writes the case-completion augmentation rows; Full Verify still has to prove them.
- **Not run:**
  - Full Verify (it runs after install)
  - Critic (suspended for candidates by the PO, 2026-11-16)
  - PO acceptance
- Stamp and install happen only on the PO's call.
- **To check at Full Verify:** the apply's refresh writes the case-completion augmentations (`harness/config/verify-case-completion-augmentations.v1.json`). Confirm that these new case ids are covered:
  - NGHF52 to NGHF62, NGHSM01 and NGHSM02
  - AHC18 to AHC23
  - C66TI-1 to C66TI-5, C66TI-PW1 to C66TI-PW3
  - the TF1/TF1B, TF2 (TF2-*), TF3B (TF3B a-i), TE1/TE2 and TG/TG2 case ids named in their notes
- **Known pre-existing reds (T36), not caused by C66:**
  - `codex-pretool-guard.test.mjs` case 42 is red on the real repo and on c66-int.
  - `po-human-approval.test.mjs` has 65 failures, identical on c66-int and on the TI clone.

## Open C66 work (not in 66x)

Three slice files are already written, in `specs/sprint-alfred-epic/plans/c66/open-slices/`. Their `clone` and `base` fields point at the old laptop clones. After the apply, create each clone fresh from the applied HEAD and set `base` to that SHA.

| package | T-items | what | source |
|---|---|---|---|
| **TN** | T37, T31 | every terminal route releases the registry member, on all runners; member-level retire; inspect tolerates a dead lock; owner-less records get a retire route; agy cancel/recover wired | toil sweep, section "Package TN". **Do this first:** without it, admission slows with every failed landing and parallel dispatch stops working. |
| **TO** | T38 | budget floor counts the targeted checks; foreground suites with long timeout; no hand-back while a started suite runs; a second report is accepted after a granted continuation | toil sweep T38; floor in `lib/dispatch-briefing-build.mjs` (about line 272), `toolBudgetFor` in `scripts/dispatch-briefing-support-1.mjs` (about line 799) |
| TA2B | T4 | Codex rules file (`.codex/rules/*.rules`, `prefix_rule`, a closed read-only verb list) seeded by onboarding | `open-slices/c66-ta2b.slice.json`; its facts carry the version-pinned format source |
| TF1C | TF1 follow-up | the `--partial` hints name `acceptPartial: true`; `acceptPartial` with zero child returns must refuse (the caller-authored fallback bypasses it today) | `open-slices/c66-tf1c.slice.json` |
| TJ3 | T7 follow-up | the pre-push hook's push log keeps `reason`, `provenance` and `productPathsRefusal` of a carry | `open-slices/c66-tj3.slice.json` |
| TB2 | T24b | refusal cause slot plus `realpathSync.native`; call sites pipeline-state-c34-12 (x4), c34-15, `lib/verify-replacement` | TB notes |
| TF2W | T5 wiring | TF2 delivered the library only. Wire `probeCriticRoute` and `criticFallbackAck` into present-plan (`scripts/pipeline-state-c34-13.mjs`, `scripts/pipeline-state.mjs`), `lib/pipeline-state-plan-approval-core.mjs` and `scripts/po-human-approval.mjs` (request verify plus signing description). Until then a request carrying the ack refuses DAB-BINDING-DRIFT, which is the safe direction. | TF2 notes |
| TI2 | T10, T1 follow-up | a pending-decisions reader for proof-wait (none exists today); a running-Goldfish notice in `register --commit` | TI notes |
| TF3C | WP-9 follow-up | which Verify call shape feeds the derived Critic diagnostic (today only `--reuse-product` at the close, after Critic preparation) | TF3B notes; may need a PO tile |
| TD | T24d, T20, T11, T29, T22 | close: RED-proof warning plus Critic rubric; stage-0 no-test warning; manual checks tracked; superseded Critic reports in the audit bundle; `close-feature-detail.md` still says "Verify twice" | toil sweep |
| TC2 | T17, T28 | declared generated paths: not a dirty baseline, one build-last step, the Elephant builds no product output | ADR-0124 |
| CC-SYNC | - | only if Full Verify reports a case id of the list above as unregistered | - |
| T27, T14, T32, T35 | - | dependency-ready queue; trailer preview; `git apply --stat/--check` read-only; read-only fetch carrier | toil sweep |
| T36 | - | triage the pre-existing reds | above |

Plan text fix still open: the F24 row of the timesinks plan says GG-22, but GG-23 is right.

## Working method on the laptop (clone-slice route)

- **Tools:**
  - `scripts/clone-slice/` (copy `*.mjs` to `scratch/agent-out/` on a fresh machine; `rehearse.mjs` goes to `scratch/agent-out/w24reh/`)
  - `scripts/export-held-chain.mjs`
  - `scripts/clone-slice/retitle-chain.mjs`
- **Flow:**
  1. Make one clone per slice from its dependency clone (`clone-of.mjs`).
  2. Build the package with `mkpkg.mjs` from the slice JSON.
  3. Build the briefing with `dispatch-briefing.mjs build --package ...`.
  4. The Goldfish commits inside its clone and saves `held-patches/c66-<slice>.{patch,notes.md,check.test.mjs}`; the host commit lands those three files.
  5. For a candidate:
     - `chain-apply.mjs` replays the patches in order into one integration clone.
     - `retitle-chain.mjs` gives them their subjects.
     - `export-held-chain.mjs` writes the chain.
     - `rehearse.mjs` replays it.
- **Landing failures seen this week and their route** (TL, TM, TM2 and TN remove the causes once installed):

  | failure | route |
  |---|---|
  | dead registry lock | `session-authority-repair.mjs heal` |
  | SDC-LOCK-HELD at the stop, or a lost record | `goldfish-host-commit-recover.mjs plan`/`apply` (it refuses while another writer runs) |
  | budget checkpoint | `dispatch-budget-grant.mjs`, then the continuation message by SendMessage |
  | admission GUARD-DISPATCH-SLOW | none without TN; with no Goldfish in flight, `routine-repair.mjs run heal --no-goldfish-running`, which may be refused SAR-BINDING-HELD (T31) |
