# c66-wp7 — the Critic merge routes an unusable child by its cause and reruns one entry in the same packet

Apply order: this patch is the delta on top of the held patch c66b (it edits the same files). It does NOT apply to a checkout without c66b; apply c66b first, then this one. The patch
touches only `lib/critic-split.mjs`, `lib/critic-split.test.mjs` (no change needed), `scripts/critic-split-merge.mjs` and `scripts/critic-split-merge.test.mjs` under `plugins/pipeline-core/`.
Criterion binding: AC-175 is the closest existing accepted criterion (a fresh bounded attempt under its unchanged Spec text); the PRD and the Spec are unchanged. PO decision 4 of the C66
time-sink plan (same-packet rerun of one entry after a briefing repair) is answered yes. Plan: S4 change A, WP-7.

## Step 0 — how "unusable" becomes "missing" (correction of S4 item 1)

The plan inferred that a child with `pass: true` plus a briefing violation is reported as missing. It is not. Read in `critic-split.mjs` (`childFormProblem`, `mergeSplitVerdicts`),
`critic-source-return.mjs` and `critic-split-merge.mjs`:

- A return that is schema-valid but contradicts itself (`pass: true` with a briefing violation, a blocker or major finding, or a trajectory other than consistent) reaches the merge as a record and is
  refused as `CSM-CHILD-INVALID`, never as missing.
- `CSM-CHILD-MISSING` comes from a different path: a child whose final message is prose without a verdict JSON leaves only a `return-problem` record, no Source return. `childrenFromPacket` then has
  no child for that entry and the library reports `no child verdict for entry X`; the script appends the recorded problem text. That is the greenfield F2 sequence (prose without JSON, then a wrong commit
  reference in the next attempt).
- Both routes used to offer only resume or a fresh Critic with the unchanged briefing, so a briefing defect was repeated.

## What it changes

- `splitRerunRoute(entryId)`: repair the briefing (fill it again from the generated Critic briefing), then run exactly that entry again in this same packet with the repaired generated briefing and merge
  again. The packet, candidate and range stay; a later usable return of that entry replaces the unusable one through the existing settle rule.
- A `pass: true` verdict with briefing violations: the refusal names the child's own violation text (up to three, each 200 characters) and offers the rerun route instead of the resume and unchanged-briefing
  routes (carried as a plain `cause: "briefing-violation"` property like `entryId`; nothing stored). The script then adds no resume repair route. A FAIL verdict is never relabelled. Contradictions without a
  briefing violation (blocker or major finding, trajectory) keep the old routes.
- `CSM-CHILD-MISSING`: the message also names the same-packet rerun of the missing entry for a briefing defect, so a whole-round redo is not the only route.
- F8: `repoFile` converts an absolute path inside the repository with `relative(root, path)` and runs the existing containment check; an absolute path outside is still refused (`CSM-USAGE`, "inside the repository").

## Checks

RED (before the production edit, in the clone): `critic-split-merge.test.mjs` 3 of 13 failed (the violation message did not name the violation or the rerun; `--split` with an absolute in-repo path gave `CSM-USAGE`).
GREEN: `critic-split-merge.test.mjs` 13 of 13 (3 new C66-WP7 cases); `critic-split.test.mjs` 11 of 11.

## Not changed / not proven

- No change to the Critic packet schema, to `critic-review.md`, to the finalizer or to the preflight (WP-8). The finalizer test file was not run here; its messages about a missing child only gained a trailing clause.
- The digest of the repaired briefing is not stored by this patch: recording it needs a packet-schema change, which is out of scope. The rerun is bound to the packet by the existing Source-return and split-digest checks.
- No new test file; the cases are in the registered merge test file. The full Verify was not run.
