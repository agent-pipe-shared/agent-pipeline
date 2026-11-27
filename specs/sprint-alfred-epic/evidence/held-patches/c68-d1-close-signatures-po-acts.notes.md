# c68-d1 — two signatures at the end: the acceptance signature carries the Critic disposition, the Antigravity Critic child is bound by the host-observed id, and the PO signing acts are one step (candidate 68, bundle D1)

Applies ONLY on top of the held patch `c68-s7` + `c68-s1` (the clone base commit `7dfd5dc35`, the repository plus those two patches). It does not apply to the repository HEAD alone: apply c68-s7 + c68-s1 first, then this patch (`git apply --check` was run against the integration clone, exit 0; against the bare repository it fails by design).
Criterion binding: AC-264 is the closest existing accepted criterion; the PRD and the Spec are unchanged.
Decision: `docs/adr/draft-two-signatures-at-the-end.md` (PO tile 2026-11-27; numbered at acceptance) and `specs/sprint-alfred-epic/plans/c68/third-signature-at-close-2026-11-27.md`, section "PO decision".

## Status per item (kept current; the last commit of the clone is authoritative)

| Item | Status | Files | Cases |
| --- | --- | --- | --- |
| 1 SIG | see below | close-critic-disposition (new), close-acceptance-record, critic-acknowledgement, critical-action-approval-card, close-coordinator-support, finish-feature | finish-feature, close-coordinator-audit-lifecycle, critical-action-approval-card (`C68-D1`) |
| 2 A7 | in patch (clone commit `502eb8e18`); hook suite green | antigravity-pretool-guard (`recipient-mismatch`, `criticReturnRecipientDenial`) | session-critic-finalizer (2), hook source pin |
| 3 R14 + A17 | PARTIAL, in patch: expired-mirror set-aside (`setAsideExpiredMirrors`, `expiredMirrorNote`), push-init ordering text, proof-present `pasteBack:false` + `next`, afterSigning "Nothing to paste back" (see open items: it is placed at the START and breaks two pins; must move to the END) | pipeline-state-c34-11/-12/-15, signed-proof-wait, push-init | push-init (50 green), po-human-approval (259 green) |
| 4 R4 | in patch: `render-signing-request --kind spec-addendum --addendum <path>` (c34-16 `handleStateVerb_38`, case line in pipeline-state.mjs, registry name in c34-1); design is already printed by `inspect`, acceptance by `finish-feature` | | round-trip `C68-D1 R4` green; the AC-264 verb-inventory pin is RED (see open items) |
| 5 X2 | in patch: `approverLabel` / `flagNamesWithOptionalBy` used by the four c34-12 recording verbs and `approve-push`; stored `operatorLabel` stands in for an omitted `--by`, never invented | | round-trip `C68-D1 X2` green |
| 6 X4 part | in patch: identical-proof replay answers "already recorded", exit 0, no mutation (ack, addendum, gate-change, push); a burned proof stays `CRITICAL-PROOF-REPLAY`; maintenance verb unchanged (its builder already refuses a re-call with `MRA-NOTHING-TO-ACKNOWLEDGE`) | | round-trip `C68-D1 X4` green (3 D1 cases, 48 total) |

## State at the budget checkpoint (honest)

The patch file is the clone commit `ef3dd9ad3` (items 1-6 plus: the `--help` dispatch fix for the new verb, afterSigning order fix, reference docs, retirement of the production of ADR-0123 Decision 2 (`criticFallbackAckForPresentation` returns `{}`), the restated `C67-1`, `C67-2`, `TF2-8` cases and the restated close-path-e2e bridge assertions). `apply --check` on the integration clone: exit 0 (185704 bytes). Green after the final edits: three-runner pin 39/39, card 38/38, critic-route-assurance 13/13, session-critic-finalizer 149/149, claude-task-output-scope-posttool 7/7, design-approval-binding 69/69, close-path-e2e G20-35 (the other close-path-e2e cases were green in the earlier full run, 7 of 9). Production files are all at or below 974 lines.

## Existing cases restated beyond item 1

- Round-trip replay assertions (ack, spec-addendum, gate-change): were `notEqual(replay.code, 0)`; now exit 0 + "already recorded" + still exactly one stored approval (PO decision X4). The maintenance replay stays a refusal (`MRA-NOTHING-TO-ACKNOWLEDGE`) with one stored approval.
- `C67-1`, `C67-2` (design-approval-binding): the production of the design-signature acknowledgement is retired (ADR draft Decision 4), so they now pin that the presentation adds nothing, the probe still reports the fallback, and an older binding carrying the key still verifies. `TF2-8`: the refusal anchor is the new typed code; the order of the older admissions is unchanged.
- `po-human-approval` A17 case keeps the pinned P2-6 wording `do not need to report back`.

## Item 1 (SIG) — what it changes

- New pure module `lib/close-critic-disposition.mjs`: the closed shape of a Critic disposition (`pipeline.close-critic-disposition.v1`: Critic round = packet id, receipt digest, route `native-isolated | instruction-bound-fallback | caller-authored`, independence label, a closed reason, review passed, open findings), `sameCriticDisposition`, the signer lines and one plain sentence (en/de). `lib/critic-acknowledgement.mjs` derives it from a consumed receipt (`criticDispositionOf`, `criticDispositionForPacket`); only a `caller-authored-fallback` verdict has one, a Source-issued (full native isolated) verdict has none.
- The acceptance request (`lib/close-acceptance-record.mjs`) takes the optional `criticDisposition`. WITHOUT it the request has exactly the eight keys and the subject digest older plugins computed (pinned by an independent recomputation), so an older signed acceptance keeps verifying; WITH it the request carries one more key and the signature covers it. The signer lines show round, route, reason, review result and open findings. The card purpose (`signatureHandoverPurpose({ kind: "feature-acceptance", criticDisposition })`) names it in en and de; the chat question names it too; the stop reason of the signature stop names it.
- The recorded acceptance carries the disposition (`- Critic disposition: {...}` line, only when there is one, so every other record is byte-identical). `acceptedCriticDisposition` returns what a recorded acceptance names and how it is vouched for: a signed record counts only through its evidence request and proof, verified against the trust anchors again at the close; an attribution record counts only in a chat project (a hand-edited attribution record in a signature project is never an acceptance).
- `assertCriticIndependenceForClose` (`scripts/close-coordinator-support.mjs`): at rigor >= 1 or high risk a caller-authored verdict is admitted by (1) an acknowledgement an older run recorded (unchanged, still counts), (2) a design-signature fold of an older run (`criticFallbackAckAtClose`, unchanged, still counts, no longer produced), or (3) the verified acceptance naming exactly the derived disposition. Otherwise it refuses with the new typed `CLOSE-CRITIC-DISPOSITION-NOT-ACCEPTED`, whose repair is to re-render the acceptance request (rerun the identical `finish-feature.mjs --one-shot` command), have the PO sign it and close; no separate acknowledgement is asked. Rigor 0 / low risk is unchanged.
- `scripts/finish-feature.mjs` derives the disposition of the bound packet (`deps.criticDispositionFn` replaces it in tests), puts it into the request, the card, the question and the record, and re-asks when a recorded acceptance names another disposition (another round, another route, other open findings).
- Because the real coordinator no longer reports `acknowledgement-required`, the pre-Verify stop `critic-acknowledgement` of finish-feature can no longer fire against it. It is left in place (existing cases pin it with a stub coordinator).

## RED before the implementation (clone, original code)

- card `--test-name-pattern=C68-D1`: tests 1, fail 1 (the purpose without a disposition equals the one with it).
- finish-feature `C68-D1`: tests 5, pass 1, fail 4 (digest pin undefined, no `Critic round` line, no `criticDisposition` in the request, question does not name it).
- close-coordinator-audit-lifecycle `C68-D1`: tests 5, pass 1, fail 4 (the close refused with `CLOSE-CRITIC-CALLER-AUTHORED` and the old repair).

## Existing cases restated (written justification, same strictness)

- `close-coordinator-audit-lifecycle.test.mjs`: "D2b ... refused ..." and the refusal in "G20-39 ... another packet, another receipt or another candidate ...", plus the first assertion of "G20-39 an acknowledged ... admits": they pinned the code `CLOSE-CRITIC-CALLER-AUTHORED` and the repair `approve-critic-acknowledgement --by <name> ...`. The PO decision (ADR draft Decision 1 and 4) retires that separate act, so they now pin the new code `CLOSE-CRITIC-DISPOSITION-NOT-ACCEPTED`, the same packet/rigor naming, the new repair text, and that the old command is no longer asked. The refusal itself is as strict as before (an unnamed disposition stays refused); an acknowledgement recorded by an older run still admits (the G20-39 admit case is unchanged otherwise).

## Not changed (so far)

- ADR-0123 Decision 1 (`probeCriticRoute`, `lib/critic-route-assurance.mjs`) stays as it is. Its fold into the design binding (`criticFallbackAck`) is no longer consulted for NEW requests as a requirement; the key stays readable and validated in `lib/design-approval-binding.mjs` and the close still honours it when an older design signature carries it. `criticFallbackAckForPresentation` is still called by `present-plan`; it answers `{}` whenever the probe has no receipt path (as in production). Retiring the production of the key outright is listed under Open items.
- Chat-mode projects: handled (attribution record names the disposition).

## Open items / not proven

- RESOLVED in the final patch: the 7 red pins in the three-runner pin (my case line for the new verb had split the `--help`/`-h` labels of the dispatch switch; `afterSigning` now opens as before and ends with the "Nothing to paste back" sentence).
- RESOLVED as load flake: `close-path-e2e` "C28 AC-108" failed once with `retire apply replays: exit 3` while other suites ran at the same time; run alone it passes both in the integration clone (2/2) and in the D1 clone (2/2).
- RESOLVED: `scripts/pipeline-state.test.mjs` failed as a whole file on one aggregated case, `N26-c the same proof replayed is refused ...` (the identical push replay now answers "already recorded", exit 0, PO decision X4). Restated at equal strictness: second and post-`git checkout` calls exit 0, the private consumption count is unchanged (proof not consumed twice), the tree stays clean; a replay for another request or a burned proof stays `CRITICAL-PROOF-REPLAY` (round-trip `C68-D1 X4`). The file is green now (`tests 1, pass 1`), the final patch is clone commit `523ee282a`.
- Green since the first checkpoint: `close-coordinator-audit-lifecycle` 24/24 (full), `push-prepare` 102/102, the check test 2/2.
- Not run after the last edits: the rest of `close-path-e2e` after the restatement (only G20-35 rerun), full `close-coordinator-audit-lifecycle`, `pipeline-state.test.mjs`, `push-prepare`, the check test after the last patch save. Earlier (before the final edits) runs: `close-path-e2e` (background run was still going), `close-coordinator-audit-lifecycle` (full), `session-critic-finalizer` (full), `critical-action-approval-card` (full), `critic-route-assurance`, `pipeline-state.test.mjs`, `push-prepare`, `claude-task-output-scope-posttool`, the check test after re-saving, `wc -l` of production files.
- R14: the cause of `GUARD-PROOF-WAIT-COMMAND-NOT-SHOWN` was not traced to a producer; delivered: ordering text, set-aside of stale mirrors, paste-nothing-back text. A driver that starts the wait itself is NOT delivered.
- Register for the Elephant: new file `plugins/pipeline-core/lib/close-critic-disposition.mjs` (architecture map/inventory; not registered here per the briefing).
- Stale texts left untouched (out of scope): `native-goldfish-host.mjs:278`, `prepare-dispatch.mjs` ~309/329, `runbook-paths.mjs:220`, `runbooks/critic-path.v1.json:140`, `skills/critic-review/SKILL.md:78`.
- Briefing mismatch: the DoD says the check test proves the patch applies to the real HEAD, while the facts forbid `git apply`; `apply --check` was run on the integration clone instead.
