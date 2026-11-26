# c66-cd1 — a released round keeps its usable Critic returns as lineage; the reviewer count follows the diff

Apply order: this patch is the delta on top of the held patch c66-wp7 (it edits the same files, `lib/critic-split.mjs` among them). It does NOT apply to a checkout without c66-wp7; apply
c66-wp7 first, then this one. It touches only these files under `plugins/pipeline-core/`: `scripts/session-critic-finalizer.mjs` (+ test), `lib/critic-packet-release.mjs` (+ test),
`lib/critic-generic-batch.mjs` (+ test), `lib/critic-split.mjs` (+ test), `skills/critic-review/SKILL.md`. `lib/critic-course-admission-support.mjs` and
`lib/critic-course-admission.test.mjs` needed no change.
Criterion binding: AC-175 is the closest existing accepted criterion (a fresh bounded attempt under its unchanged Spec text); the PRD and the Spec are unchanged. PO decision 2026-11-25
(one full Critic at the end, then delta rounds over corrected areas only, on all three runners).

## Cause (read-only recon of the greenfield run, confirmed in code)

A split round 1 never finalized (a child return was unusable). The packet was released and the course superseded with no registered lineage, so the course admission numbered the next
round 1 again (`registeredRounds` 0, `critic-course-admission.mjs` round derivation) and it ran full and split again. Two silent steps decided that: the release dropped what the usable
children had returned, and `takeoverState` treats a released round as "nothing to lose".

## Delivered

- (2) Release keeps usable returns. `releaseCriticPacket` reads the packet's split Source returns before it moves the packet and writes the usable ones into the append-only audit record
  as `keptReturns: [{ entryId, verdictSha256, pass, findingCount, severities }]` (digest-bound index; the returns themselves stay in the parked packet directory; no finding text, no
  path). Usable is the closed `splitChildUnusable` definition after the shared settle rule. A packet without returns writes the same audit record and result as before (the field is only
  present when non-empty). New read function `keptReturnsOfReleasedPackets({ controlRoot, specPath | packetIds })`.
- (2) A new FULL round needs the explicit yes. `admitSessionCriticReview` refuses with `SCF-PARTIAL-ROUND-FULL-REPEAT` when a released packet of the same spec kept returns and the round is
  not a correction-diff round, unless the admit request carries `"confirmFullRound": true` (optional boolean request key, validated in `validateCliRequest`; the replay of a held packet
  and every delta round are unaffected). Every other admission check still applies after the yes.
- (2) `critic-generic-batch.mjs`: when the owning batch's released packets kept returns, the `CGB-CONFLICT` repair names those returns and the `confirmFullRound` decision and no longer
  invites `supersede-course-takeover`; `inspect-course-takeover` lists them (`keptReturns`), and the supersede audit records them.
- (3) A child judged "not verifiable" only because no stripped authorship projection was among its evidence (no blocker or major finding, no briefing violation, the evidence names the
  projection as absent) is `CSM-CHILD-INVALID` with the cause `briefing-violation`, so the merge script's existing briefing-defect branch applies: rerun that one entry in the same packet
  (WP-7 route), no resume hint. A FAIL child with a real finding stays FAIL.
- (4) `buildCriticSplit`: on a delta round whose reviewable changed paths all lie inside the paths cited by the findings of the consumed round whose candidate is the base, and whose count is
  within the one-Critic bound, the result is `null` (one Critic) instead of a module split. Read-only (a plain read of the control store; no import of the write API of
  `critic-delta-targets.mjs`; the pin on the preflight import closure holds).
- (5) `skills/critic-review/SKILL.md`: one sentence under the course steps.

## Stop for (1): finalizing a split round from its usable children (NOT delivered)

Item (1) needs three changes outside the clone edit list, and one of them is the Critic result schema finish-feature reads:

1. `scripts/session-critic-finalizer-cli-support.mjs` `splitOriginGate` (lines about 205-206) refuses `SCF-SPLIT-CHILD-MISSING` for every entry without a record unless a PO exception
   names it; a partial round needs a typed "unreviewed entries" input there.
2. `lib/critic-session-result.mjs`: the closed `RESULT_KEYS` / `validateResult` / `receiptFor` (and the receipt validator in `lib/session-critic-finalizer-read.mjs`) have no field for the
   recorded unreviewed entries; a new optional `unreviewedEntries` (entry ids plus their paths) is the exact field, and the merged verdict must carry `pass: false` for it.
3. `scripts/critic-split-merge.mjs` `--packet` refuses `CSM-CHILD-MISSING` and `lib/critic-delta-targets.mjs` `deriveCriticDeltaTargets` would have to add the unreviewed entries' paths to
   the next delta scope.

No partial-merge code was left in `lib/critic-split.mjs` (it would be unreachable). ADR-0110 stays the only way to skip an entry. Until (1) is built, the packet-level repair is the
fresh Critic for exactly the missing entry in the same packet (`splitFreshCriticRoute`, `splitRerunRoute`), and (2) above stops a silent second full round.

## Not changed / not proven

- "never more entries than modules with changed files" (4, second clause) holds by construction except where a group alone exceeds the one-Critic bound (it must still be cut so that no
  entry is larger than one Critic reads); not changed, and not pinned with a new case.
- `releaseActionsOf` cost text ("reviewed nothing the course keeps", `critic-generic-batch-support.mjs`, out of scope) is unchanged for an OPEN packet that already holds usable returns.
- The merge script appends its resume route only for causes other than `briefing-violation`; reusing that cause for (3) avoids touching it.
- The `supersede-course-takeover` verb itself is not gated (its request keys are closed in `session-critic-finalizer-cli-support.mjs`); the gate is the admit of the new full round.
- The new cases of `critic-packet-release.test.mjs` run with the plain runner, because the case-id list of that file is pinned in `harness/config/verify-case-completion-augmentations.v1.json`
  (not in scope). Cases for the finalizer and generic-batch suites are added inside existing cases for the same reason.
- No new test file other than the briefed check file. Full Verify not run (Coordinator).
- (3) is a wording match on the child's `trajectory_evidence` (every clause that reports something absent or unverifiable must name the stripped projection; a blocker or major finding, a
  briefing violation or a second missing artifact keeps the child a FAIL); it is not a structural signal.
- Nothing asserts that the supersede audit carries `keptReturns` (only the inspection result does).
- The full-round gate is keyed on the spec path only and never expires; it also applies to a generic-batch first round under the same spec (it is lifted by `confirmFullRound: true`).

## Deviations from the briefing

- The briefed "existing full-round escape" `--confirm-full-round` belongs to `register-feature-package.mjs` / `feature-package-registration.mjs` (outside the edit list). The gate at admit uses
  a new optional admit-request key `confirmFullRound` (boolean) instead.
- The SKILL sentence says a delta round is reached after a finalized round; it does not say "partly finalized", because (1) is not built.
- (4) second clause not built (see above); (4) first clause keeps the one-Critic file bound.
- Item (1) is a stop (above), so the dispatch outcome is `checkpoint`.

## Checks

RED (before the production edit, in the clone): `critic-split.test.mjs` 15 cases, 2 failed: (3) `expected 'CSM-CHILD-INVALID', actual null` and (4) `every changed path is inside the prior finding
set: one Critic` (the split was still built, 18 of 20 files in part 1). `critic-packet-release.test.mjs`: the new case failed at import (`does not provide an export named
'keptReturnsOfReleasedPackets'`). The finalizer and generic-batch cases were written before the code but were not run RED.
GREEN (final tree unless stated): `critic-split.test.mjs` + `critic-packet-release.test.mjs` 21 of 21; `critic-generic-batch.test.mjs` 41 of 41. The finalizer suite was run once during the
edits (140 of 141; the one failure was my own half-finished edit of `critic-generic-batch.mjs` while that run was in flight), so it is not claimed green; see the dispatch report for its rerun.
