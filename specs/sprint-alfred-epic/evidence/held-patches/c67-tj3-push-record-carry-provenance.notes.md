# c67-tj3 — the pre-push hook's push log keeps the reason and provenance of a carry (candidate 67)

Applies on top of candidate 66x as installed (base 390c4f822: it already holds TF1, TF1B, TJ2 and TA1). Follow-up to TJ2 (`c66-tj2-product-paths-follower-reuse.notes.md`, "Open item outside the write list"). Criterion binding: AC-175 is the closest existing accepted criterion; the PRD and the Spec are unchanged.

## What it adds

- `plugins/pipeline-core/lib/pre-push-hook-install-core.mjs` (generated hook source): the object pushed into `options.carried` gets `reason` (always, the decision's reason) and, only when the decision has them, `provenance` (`verifiedCommit`, `verifiedTree`, `followerCommit`, `productSetSha256`) and `productPathsRefusal`. `recordLog` copies that list unchanged as `carriedForward`, so the push log an auditor reads now names why a record was carried and what it was bound to. No key is renamed or dropped (append-only evidence); the existing evidence-only carry keeps its exact shape plus `reason`. The carry decision itself is unchanged.
- `plugins/pipeline-core/lib/push-gate-real-decision-carry.test.mjs`: RDC8 (real repository, declared `productPaths`, docs-only follower pushed through the generated hook: `carriedForward` entry has reason `PRODUCT-SET-IDENTICAL` and the four provenance fields equal to the real commits and tree) and RDC9 (evidence-only carry: reason `EVIDENCE-ONLY`, no `provenance` and no `productPathsRefusal` key).

## Checks

- RED before the production edit (inside the clone): RDC8 and RDC9 failed with `actual: undefined, expected: 'PRODUCT-SET-IDENTICAL'` / `'EVIDENCE-ONLY'` (the log entry had no `reason`).
- GREEN after: `push-gate-real-decision-carry.test.mjs` 14 of 14; `evidence-carry-forward.test.mjs` 20 of 20; the check file asserts the patch applies to the repository root and touches only the two named files.

## Not changed / not proven

- RDC8 configures the push gate alone: the Security record is never reused by product set, so with the security gate on the same push is refused for Security (outside this item).
- The malformed-`productPaths` branch (`productPathsRefusal`) is carried by the same spread but has no real-hook case of its own; a refused decision never reaches the push log's `carriedForward`, and a malformed key behaves as undeclared, so it only appears alongside an evidence-only carry.
- `push-prepare` readback and `guard-push` output are unchanged. No full Verify run was made.
