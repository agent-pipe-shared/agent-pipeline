# c67-tf1c — every partial-round hint names the finalize input acceptPartial, and acceptPartial with no usable return refuses

Apply order: delta on top of candidate 66x as applied (the repository HEAD 390c4f822); `git apply --check` against the repository root exits 0.
Touches only: `plugins/pipeline-core/scripts/critic-split-merge.mjs` (+ test), `scripts/session-critic-finalizer-cli-support.mjs`, `scripts/session-critic-finalizer.test.mjs`, `skills/critic-review/SKILL.md`.
Criterion binding: AC-175 is the closest existing accepted criterion (a fresh bounded attempt under its unchanged Spec text); the PRD and the Spec are unchanged. Follow-up to c66-tf1 and c66-tf1b (the route wording gap their notes named).

## What

1. `critic-split-merge.mjs` `PARTIAL_ROUTE` now ends with "The finalize request then carries acceptPartial: true."
2. `splitChildMissingMessage` (cli-support): the SECOND line (the `or:` alternatives) adds the partial route: `critic-split-merge.mjs --partial`, then finalize with `acceptPartial: true`, the round is never a pass. The first line (the 200-character, CLI-cut line) is byte for byte unchanged (pinned with a literal fixture).
3. `SKILL.md`: the one existing sentence about the `--partial` merge now says the finalize request then carries `"acceptPartial": true`.
4. `splitOriginGate`: when the packet holds no Source return at all and the context has `acceptPartial: true`, it refuses `SCF-SPLIT-CHILD-MISSING` with the same message (every entry not named by a PO exception) before the caller-authored fallback. Without `acceptPartial` the fallback is unchanged.
5. Cases: merge suite one case (refusal names `--partial` and `acceptPartial: true`); finalizer suite two cases (message second line and unchanged first line; zero returns with acceptPartial refuses, without it the fallback holds, one usable return still finalizes partly with two unreviewed entries).

## Why

The partial route worked but was not discoverable: no message named the finalize key. The zero-return fallback came before the missing-child check, so `acceptPartial: true` with no child return would have finalized caller-authored, bypassing the TF1 "at least one usable child" rule.

## Not changed / not proven

- The hand-fed route without Source returns and without `acceptPartial` still finalizes caller-authored (unchanged, noted in the c66-tf1b notes). No existing case relied on `acceptPartial` with zero returns (both suites stay green).
- No SKILL size or wording pin was run beyond the two targeted suites; Full Verify not run (Coordinator).
- The 200-character first line and its cut rule are untouched.

## Checks

RED (before the production edit, in the clone): merge suite case `C67-TF1C` failed (message lacked `acceptPartial: true`); finalizer suite failed `C67 TF1C (1)` (second line was only the next-round alternative) and `C67 TF1C (2)` (`Missing expected exception`, the zero-return gate returned the fallback).
GREEN: critic-split-merge suite 15 pass / 0 fail; session-critic-finalizer suite 147 pass / 0 fail.
