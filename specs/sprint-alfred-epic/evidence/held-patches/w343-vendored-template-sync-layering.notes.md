# w343 - vendored template sync layering (candidate 33, slice C33-L1)

Criterion binding: AC-108 is the closest existing accepted criterion; the PRD and the Spec are unchanged.

## What

`plugins/pipeline-core/scripts/check-vendored-template-sync.mjs` imported
`harness/scripts/generate-vendored-canon.mjs` (the one forbidden-dependency finding of the boundary check).
The pure pair derivation (`vendoredTemplatePairs`, a listing of `templates/prompts`) moves into ONE new file,
`plugins/pipeline-core/lib/vendored-template-pairs.mjs`. The check script imports it from there; the
generator imports it too and still exports `vendoredTemplatePairs` under the same name. All other exports
(`TEMPLATE_PAIRS`, `checkVendoredTemplateSync`, `main`, the generator's exports) and the CLI are unchanged.

## Order

A delta on the consumer-safe-paths patch 05 of the candidate 33 chain (base 1260a8f27): apply that patch first.
It does not apply to the real checkout alone; its `apply --check` was run against a clone holding that patch (exit 0).

## Proof (clone)

- check-vendored-template-sync.test.mjs 6/6, generate-vendored-canon.test.mjs 9/9, check-doc-contracts.test.mjs 76/76,
  architecture-boundary-check.test.mjs 28/28.
- Boundary check on the clone: violations 127 -> 126, forbidden-dependency 1 -> 0, no other rule count rose.
- The check test of this patch was RED (patch absent) before the work and is GREEN after.

## Not changed

Option (b) was not needed: the derivation is a pure directory listing. No caller moved. No schema, status, writer or test file added.

## Not proven / open

- OPEN, needs one more file: `harness/scripts/check-consumer-safe-paths.mjs` carries two ALLOWLIST entries
  (lines near 663-676) for the removed `await import(".../generate-vendored-canon.mjs")` and its comment. They now match
  nothing, so check-consumer-safe-paths.test.mjs fails 2 cases (AC-11 real-ALLOWLIST, entries-still-exist). Deleting those two entries
  (that file was outside this slice's scope) turns it green; this patch does not contain that edit.
- Gate change in the check script: pairs are now derived when `<root>/templates/prompts` exists, otherwise the static list is used
  (before: when the harness module was importable). Identical in a source checkout and in a plugin-only install; differs only for an
  explicit `root` fixture lacking that directory (before: ENOENT throw, now: static list).
- Verify, Critic review and PO acceptance are not run.
