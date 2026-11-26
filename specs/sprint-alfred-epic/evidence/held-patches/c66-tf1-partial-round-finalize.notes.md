# c66-tf1 — a split round with partly usable returns finalizes as round 1; its unreviewed entries enter the delta scope

Apply order: this patch is the delta on top of the held patch c66-int, and c66-int already carries every C66 held patch up to and including c66-cd1 (it edits the same files:
`lib/critic-split.mjs` and its test, `lib/critic-session-result.mjs`, `scripts/session-critic-finalizer.test.mjs`, `skills/critic-review/SKILL.md`). It does NOT apply to a checkout without c66-int;
apply c66-int first, then this one (`git apply --check` of this patch against the c66-int checkout exits 0; against the plain repository it does not, and is not expected to).
It touches only these files under `plugins/pipeline-core/`: `scripts/session-critic-finalizer-cli-support.mjs`, `lib/critic-session-result.mjs`, `lib/session-critic-finalizer-read.mjs`,
`scripts/critic-split-merge.mjs` (+ test), `lib/critic-delta-targets.mjs`, `lib/critic-split.mjs` (+ test), `scripts/session-critic-finalizer.test.mjs`, `skills/critic-review/SKILL.md`.
`lib/critic-course-admission.test.mjs` needed no change.
Criterion binding: AC-175 is the closest existing accepted criterion (a fresh bounded attempt under its unchanged Spec text); the PRD and the Spec are unchanged. PO decision 2026-11-25
(one full Critic at the end, then delta rounds over corrected areas only, on all three runners).

## STATUS: checkpoint. The in-scope parts are built and green; the round cannot finalize partly until two files outside the briefed list are edited

The whole feature hangs on two seams that lie outside the edit list. Nothing in this patch lets a round with an unreviewed entry reach a stored result without the field that records it
(the gate keeps refusing `SCF-SPLIT-CHILD-MISSING` unless it is told, in the split context, that a partial round is accepted), so the built parts are dormant, not unsafe.

**Do not apply this patch without the finalizer wiring of item 1:** the `--partial` hint of the `CSM-CHILD-MISSING` refusal and the SKILL sentence advertise a route that finalize still refuses
(`SCF-SPLIT-CHILD-MISSING`) until it is wired (CD1 withheld its SKILL wording for the same reason; here the briefing prescribes the sentence).

1. `scripts/session-critic-finalizer.mjs` (finalize, about lines 444-461 and `buildResult`, line 304). Three edits: (a) the split context built at about line 452 gets
   `acceptPartial: options.acceptPartial === true`, where `acceptPartial` is a NEW optional boolean key of the finalize request, validated next to `confirmFullRound` (the same pattern, about
   lines 42-43 of that file; the finalize request keys are closed there). It must be an explicit opt-in and never unconditional: with `acceptPartial: true` set always, the existing finalizer
   cases for a missing child (`SCF-SPLIT-CHILD-MISSING`, the J20 and G20-72 cases) would turn into `SCF-SPLIT-MERGE-MISMATCH`, and an unusable return would become silently unreviewed instead of
   naming the fresh-Critic route (`splitFreshCriticRoute`); (b) `buildResult` takes a new optional parameter `unreviewedEntries` and, when it is a
   non-empty array, writes it as the result key `unreviewedEntries` (key order is irrelevant; `validateResult` already accepts exactly that optional key); (c) the call at about line 460
   passes `unreviewedEntries: independence.unreviewedEntries` (the origin gate result already carries it). `validateResult`, `receiptFor` and `validateSessionCriticReceipt` need nothing more.
   Add a finalize walk to the finalizer suite (children a, b of a three-entry split return, the third has none; `critic-split-merge.mjs --packet <id> --partial --out ...`, finalize,
   assert `receipt.unreviewedEntries`, `reviewPass false`, and that a second round for the unreviewed entry carries it into `delta-scope.json`).
2. `lib/critic-lapsed-findings.mjs` (`readLapsedCriticFindings`, read by `close-coordinator.mjs critic-standing`). The briefed rule "finish-feature must still refuse to close on a round that
   has unreviewed entries and no later delta round covering them" is NOT enforced by anything in this patch and cannot be by the briefed files. What stops a close today: the partial round's
   receipt has `reviewPass: false`, so `critic-standing` reports `failed` (0 blocker, 0 major, 0 minor) and `finish-feature.mjs` stops with `ONESHOT-CRITIC-NOT-PASSED` for THAT packet.
   What does not stop it: a LATER passing delta round of the same feature closes through its own packet, and nothing compares that round with the unreviewed paths of the earlier one
   (the lapsed-findings reader tracks findings, not unreviewed entries; its internals were not read for this note, only its exports, so the proposed check is not verified against the file). The
   exact check: `readLapsedCriticFindings` reads `unreviewedEntries` of every consumed round of the feature and reports
   an entry open until a later reviewed round's `delta-scope.json` `unreviewedPaths` contains all its paths and that round passed; `critic-standing` then answers `earlier-findings-open` and the
   existing close refusal applies. No edit of `finish-feature.mjs` is needed for that. Also check there: the failed zero-finding standing offers the minor-findings residual acceptance text
   (`finish-feature.mjs` ONESHOT-CRITIC-NOT-PASSED branch for `majors === 0`); a PO residual acceptance of a partial round must not be able to cover an unreviewed entry (ADR-0111 accepts
   findings, not unreviewed code).

## Delivered (all inside the edit list)

- (1) `lib/critic-split.mjs` `mergeSplitVerdicts(split, children, exception, options)`: a new fourth argument `{ partial: true }`. Every entry without a usable return (no child, or the closed
  `splitChildUnusable` set: `CSM-CHILD-INVALID`, `CSM-CHILD-OUT-OF-SCOPE`) is returned as `unreviewed: [{ entryId, paths }]`; at least one usable child is required (`CSM-CHILD-MISSING`
  otherwise); every other refusal stands (duplicate child, unknown entry, unattributed child, duplicate finding). The merged verdict of a round with an unreviewed entry has `pass: false`,
  a trajectory of at least `not verifiable`, and one more evidence line naming the entries; a FAIL child stays FAIL with its findings; an unusable child's findings go with it. A partial merge
  with nothing unreviewed is byte-identical to the plain merge. A PO-excepted entry (ADR-0110) is never listed as unreviewed, and ADR-0110 stays the only way to skip an entry.
- (1) `scripts/session-critic-finalizer-cli-support.mjs` `splitOriginGate`: reads `context.acceptPartial === true`; only then does a missing or unusable entry not refuse, and the gate result carries
  `unreviewedEntries` (entry id and paths). The caller's verdict must equal the partial merge of exactly the returned children (`SCF-SPLIT-MERGE-MISMATCH` otherwise). Without the flag every
  refusal is exactly today's.
- (1) `lib/session-critic-finalizer-read.mjs` `validUnreviewedEntries` (new export) and the receipt validator; `lib/critic-session-result.mjs` `validateResult` and `receiptFor`: the optional
  key `unreviewedEntries` (1 to 256 entries with unique ids, each 1 to 4096 unique one-line paths). Binding rules, both validators: only in a split round (`splitSha256` present), the verdict must
  have `pass: false` (result) / `reviewPass: false` (receipt; `receiptFor` writes false), not with a round-scope PO exception. A result or receipt without the key validates exactly as before.
- (2) `scripts/critic-split-merge.mjs`: the value-less flag `--partial` (`--packet` or `--split`/`--child`, also with `--po-exception`) merges the usable children and prints
  `unreviewedEntries` beside the verdict; the `CSM-CHILD-MISSING` refusal now names `--partial` as the alternative to another Critic run. Without the flag nothing changes. The flag is explicit
  (a deviation from the briefing's "merges the usable children": an automatic partial merge would let a missing child finalize by default and would have changed the refusals the existing cases pin).
- (3) `lib/critic-delta-targets.mjs`: when the consumed round (candidate = delta base) recorded `unreviewedEntries`, `deriveCriticDeltaTargets` adds their paths to `changedPaths` and to a new
  manifest key `unreviewedPaths`, and takes their hunks from the FULL round-1 range (the base of that round's `reviewRange` to the new candidate), not from the correction diff; the correction
  diff keeps its own hunks for every other path. A parent without the key gives the manifest of today (no new key, same digest). `lib/critic-split.mjs` `priorFindingPaths`: a consumed round with
  unreviewed entries returns the empty set, so the CD1 single-Critic collapse does not apply to the delta after it.
- (4) `skills/critic-review/SKILL.md`: the CD1 sentence now reads "after a finalized or partly finalized round" and names `--partial`.

## Not changed / not proven

- `scripts/session-critic-finalizer.mjs`, `lib/critic-lapsed-findings.mjs`, `scripts/finish-feature.mjs`, `scripts/close-coordinator.mjs` (see STATUS). No change to the round cap.
- Which range the delta PACKET carries (and so which paths the delta Critic is shown) is decided by preflight and course admission, outside the edit list. This patch puts the unreviewed paths
  and their full-range hunks into the delta manifest (what the hunk confinement lets a finding stand on); that the delta Critic is also shown those paths in its packet range is not proven here.
- Only the immediately preceding consumed round's `unreviewedEntries` are carried. An unreviewed entry the next delta round does not cover is not carried a third time by this patch (the
  lapsed-findings check named above is where a multi-round carry belongs).
- The delta split of `buildCriticSplit` is built from the changed paths of the delta range; unreviewed paths outside that range are not added to its entries (the split coverage check requires
  that every entry path is a changed path of the range).
- No finalize-level walk (it needs the finalizer edit); the origin gate, the validators, the merge and the manifest are tested directly.
- The merged-verdict wording (one added evidence line, trajectory raised to `not verifiable`) is a design choice of this patch, pinned only by `critic-split.test.mjs`.
- `harness/config/verify-case-completion-augmentations.v1.json` pins the case list of `critic-course-admission.test.mjs` only; the suites touched here are not in it. No new test file other than
  the briefed check file. Full Verify not run (Coordinator).

## Checks

RED (before the production edit, in the clone): `critic-split.test.mjs` 20 cases, 5 failed (the three partial-merge cases: `no child verdict for entry b, c`; the collapse exemption: `the same prior
round with unreviewed entries is not collapsed into one Critic`; the delta manifest: `actual: undefined, expected: [ 'src/y.mjs' ]`). `critic-split-merge.test.mjs` 14 cases, 1 failed (the refusal named no
`--partial`). The three new finalizer-suite cases were written before the code and were not run RED separately.
GREEN (final tree): see the dispatch report for the counts of the six targeted checks.
