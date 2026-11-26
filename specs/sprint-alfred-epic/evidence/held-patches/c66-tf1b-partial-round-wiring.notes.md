# c66-tf1b — a partly finalized split round reaches its receipt, and an unreviewed entry keeps the close refused until a later passing round covers it

Apply order: this patch is the delta on top of the held patch c66-tf1, which is the delta on top of c66-int (c66-int already carries every C66 held patch up to and including c66-cd1). It edits files
that c66-tf1 also edits (`scripts/session-critic-finalizer.test.mjs`). It does NOT apply to a checkout without c66-int and c66-tf1: apply c66-int, then c66-tf1, then this one (`git apply --check` of this
patch against the c66-tf1 checkout exits 0; against the plain repository it does not, and is not expected to).
It touches only these files under `plugins/pipeline-core/`: `scripts/session-critic-finalizer.mjs` (+ test), `lib/critic-lapsed-findings.mjs`, `lib/critic-review-lineage.test.mjs`,
`lib/pins/close-coordinator-refuses-a-required-critic-without-evidence.test.mjs`, `scripts/finish-feature.mjs`.
Criterion binding: AC-175 is the closest existing accepted criterion (a fresh bounded attempt under its unchanged Spec text); the PRD and the Spec are unchanged. PO decision 2026-11-25 (a split round
with partly usable returns counts as round one; its unreviewed entries are reviewed in the delta round; a full restart only with `--confirm-full-round`).

## What

This is the second half of TF1: it closes the two seams the TF1 notes (section STATUS) named. After c66-tf1 the merge, the validators and the delta manifest existed but dormant.

1. `scripts/session-critic-finalizer.mjs`:
   - New optional boolean finalize request key `acceptPartial`, validated next to `confirmFullRound` in `validateCliRequest` (the key list is closed; a non-boolean refuses with `SCF-REQUEST`), carried by the
     CLI `common` options exactly like `confirmFullRound`.
   - The split context of `finalizeSessionCriticReview` gets `acceptPartial: options.acceptPartial === true`: an explicit opt-in, never unconditional. Without the key (or with `false`) a missing child still
     refuses `SCF-SPLIT-CHILD-MISSING` (the J20 and G20-72 cases stay as they were; the unusable-return route naming the fresh Critic is untouched).
   - `buildResult` takes the optional `unreviewedEntries` and writes the result key only when it is a non-empty array; the call passes `independence.unreviewedEntries` (what the origin gate returned).
     `validateResult`, `receiptFor` and the receipt validator (c66-tf1) needed nothing more.
2. `lib/critic-lapsed-findings.mjs` (the reader behind `close-coordinator.mjs critic-standing`; `close-coordinator.mjs` itself is unchanged):
   - New `readRoundUnreviewedState` (default reader: the consumed round's recorded `unreviewedEntries`, the `unreviewedPaths` of that round's own `delta-scope.json`, and whether it passed), and the pure
     `openUnreviewedEntries(rounds)`.
   - `readLapsedCriticFindings` reads that state for every round of the retained course and adds each entry still open to `open` with `state: "unreviewed-entry"`. An entry of round N is closed only when a
     LATER round carried every one of its paths in its delta scope and a round that passed ran at or after that round. A round that cannot be read says nothing (same fail-soft as the rest of the reader). The
     status becomes `open`, so `critic-standing` answers `earlier-findings-open` (bound round passed) or `failed` with `earlierOpen` (the partial round itself, `reviewPass: false`), and the existing close
     refusal applies (`CLOSE-CRITIC-EARLIER-FINDINGS-OPEN`, `ONESHOT-CRITIC-EARLIER-FINDINGS-OPEN`).
   - `describeLapsedFinding` and `lapsedFindingsRepair` know the state: the repair names the delta round (`register-feature-package.mjs --add-delta-request`) and says that no residual acceptance is offered.
   - A PO residual acceptance (ADR-0111) of a partial round never covers an unreviewed entry: the rule does not look at acceptance at all (`latestAcceptedFn: () => true` still leaves it open; pinned).
3. `scripts/finish-feature.mjs` (the briefing allowed it only for the acceptance guard; net +2 lines, the file was already 1007 lines, over the 1000 bound, before this patch; FFS splits it elsewhere): one
   import (line 18); in the `ONESHOT-CRITIC-NOT-PASSED` branch (line 388, the `acceptance` text) the repair of the standing (`standing.earlierRepair`, built by `close-coordinator.mjs` through
   `lapsedFindingsRepair`) replaces "Only minor findings are open, so the PO may instead accept them" when `standing.earlierOpen` holds an unreviewed entry; in the
   `ONESHOT-CRITIC-EARLIER-FINDINGS-OPEN` list (the `named` line, about line 404) an unreviewed entry is described by `describeLapsedFinding`. The `named` change is wording, not the guard. A recorded
   acceptance never reaches the close: the earlier-open check right after the branch stops it.
4. Tests: `session-critic-finalizer.test.mjs` one finalize walk; `critic-review-lineage.test.mjs` one block (open/closed/partly covered/covered by a round that failed then a later pass/accepted/unreadable/
   no packet id/repair text); the close-coordinator pin one case (real course and real packets).

## Why

c66-tf1 made a partial merge possible but the finalizer refused it, and a LATER passing delta round of the same feature closed through its own packet without anything comparing it with the unreviewed
paths of the earlier round. Both were named in the TF1 STATUS section; both premises were confirmed in the clone before the edit (RED below).

## Design choices worth a Critic's eye

- **Deliberate widening of the briefed closing rule (ACCEPTED AS BUILT by the Coordinator; findings from the review of it are tracked as lineage findings).** The briefing says an entry stays open "until a LATER round that passed has a delta-scope.json whose `unreviewedPaths` contain all its
  paths". Implemented here: until a later round carried all its paths AND a round that passed ran at that round or after it. The two differ only when the covering delta round FAILED and a still later round passed.
  Evidence for the change, as fact: the c66-tf1 notes (Not changed / not proven) state that only the immediately preceding consumed round's `unreviewedEntries` are carried into a delta scope, so after one failed
  covering round the next delta scope no longer lists the entry, and the literal rule can never close it: the close stays refused and no delta round can ever carry the entry again. To switch back to the literal
  rule: in `lib/critic-lapsed-findings.mjs` `openUnreviewedEntries`, replace `coveredAt >= 0 && later.slice(coveredAt).some((candidate) => candidate.passed)` by `later.some((candidate) => candidate.passed &&
  unreviewed.paths.every((path) => candidate.deltaUnreviewedPaths.includes(path)))`, and flip the assertion `reviewed in round 2, corrected and passed in round 3` of `critic-review-lineage.test.mjs` from `clear` to
  `open`. The briefed case (the covering round itself passes) behaves exactly as briefed. A better long-term fix (not done, outside this slice) is to carry still-open entries through every later delta scope in
  `lib/critic-delta-targets.mjs`; then the literal rule closes correctly.
- The unreviewed entry is put into the existing `open` list rather than a new list, so `close-coordinator.mjs` (outside the briefed list) needed no edit; its text "blocker/major finding(s) of an earlier round"
  is therefore slightly broader than the truth for this state (the entry itself is described correctly by `describeLapsedFinding`).

## Not changed / not proven

- `scripts/close-coordinator.mjs`, `scripts/critic-split-merge.mjs`, `scripts/session-critic-finalizer-cli-support.mjs`, `skills/critic-review/SKILL.md`, the round cap: unchanged.
- **Route wording gap (outside this slice; the Coordinator briefs it separately, together with the hand-fed fallback path below):** the c66-tf1 `--partial` hint (`critic-split-merge.mjs` `PARTIAL_ROUTE`) and the SKILL sentence say to merge with `--partial`, but finalize takes the
  result only when the finalize request also carries `"acceptPartial": true`. Neither names that key, and the `SCF-SPLIT-CHILD-MISSING` message (`splitChildMissingMessage`, cli-support) does not either. The route
  works; it is not discoverable. The fix is one sentence in those three places. See the check results below for the suites that were run against the old wording.
- The finish-feature change has no case of its own: `finish-feature.test.mjs` is outside the briefed list. It was checked with a temporary case in the clone (removed again, not part of the patch), shape:
  `oneShotFixture({ continuity: true, resultBound: false, criticStanding: { status: "failed", blockers: 0, majors: 0, minors: 0, earlierOpen: [{ findingId: "unreviewed:<packet>:c", severity: "unreviewed",
  originPacketId: "<packet>", evidenceSha256: null, state: "unreviewed-entry", reviewId: "r1", entryId: "c", paths: ["src/c.mjs"] }], earlierRepair: "x" } })`; `oneShotClose(f.input, { runCommand: f.runner })`
  gives `ONESHOT-CRITIC-NOT-PASSED` whose repair matches `/never covers unreviewed code[\s\S]*delta round/` (with a real `earlierRepair`) and offers no `approve-residual-acceptance --by`; the same standing with
  `residualOnRecord: true` and `residualAcceptedFn: () => true` gives `ONESHOT-CRITIC-EARLIER-FINDINGS-OPEN` whose reason matches `/unreviewed entry c \(1 path\) of Critic round c{32}, never reviewed/`. Worth adding
  as a real case. The guard depends on `standing.earlierOpen`: when the lapsed read is `unavailable` (no registered lineage yet) `critic-standing` sends none, the old "only minor findings" offer prints again
  for a 0/0/0 partial round, and `close-coordinator.mjs` (which passes an unavailable read, like for findings) does not stop the close either. Same posture as findings; not widened here.
- The close-coordinator pin case injects the per-round unreviewed state (`readRoundFn`) into a real course with real packets: a real partly finalized split round needs the split fixture of the finalizer suite.
  The finalizer walk proves the real receipt, the real consumed result read by the DEFAULT reader (`readRoundUnreviewedState`), and the delta-scope derivation; it does NOT admit a second round: it calls
  `deriveCriticDeltaTargets` and `writePacketDeltaScope` itself on a scratch directory (a deviation from the briefed walk "the next delta round's delta-scope.json"). The reader proves the open/closed rule; no
  single test walks a real partial round through `critic-standing` and the close CLI.
- Hand-fed route (read from the code, not run): `splitOriginGate` returns the caller-authored fallback when the packet holds no Source return at all, before any partial logic, so a hand-fed `--split/--child
  --partial` verdict can finalize without `acceptPartial` and without `unreviewedEntries` (a failed caller-authored round, `reviewPass: false`, nothing recorded as unreviewed). Any fix is in
  `session-critic-finalizer-cli-support.mjs`, outside this slice.
- `pipeline-state.mjs approve-residual-acceptance` itself is not changed: it can still RECORD an acceptance for a partial round (and Verify may read the round as accepted); the close then refuses on the unreviewed
  entry. Refusing the recording needs that file.
- Which range the delta PACKET shows the delta Critic is decided by preflight and course admission (see the c66-tf1 notes); not proven here. Full Verify not run (Coordinator).

## Checks

RED (before the production edit, in the clone):
- finalizer suite, case `C66 TF1B (1)`: failed at `acceptPartial false is no opt-in` (actual `SCF-REQUEST`, expected `SCF-SPLIT-CHILD-MISSING`): the key was unknown, so the partial route could not be requested.
- `critic-review-lineage.test.mjs`: failed with actual `'clear'`, expected `'open'` (a partial round alone read as clear).
- close-coordinator pin, case `(n) C66 TF1B`: failed with actual `clear`, expected `open` (the real course read clear with an unreviewed entry in round 1).
- Premise 1 (finalize refuses `SCF-SPLIT-CHILD-MISSING` on the partial merge today): reproduced (plain request, same walk). Premise 2 (a later passing round closes without looking at the unreviewed entry): reproduced (the reader answered `clear`).
GREEN (final tree): see the dispatch report for the counts of the six targeted checks.
