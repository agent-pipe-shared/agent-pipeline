# c69-r2a — ADR-0001 to ADR-0045 reconciliation review for the 0.7.0 release record

Applies after the c69 integration patches R1, I1, I2 and I2B (it is a delta on that state; it does not apply to the repository before them). Apply it with `git apply` in that order.

## What it adds

- One new file, `specs/sprint-alfred-epic/plans/c69/adr-reconciliation-review-0001-0045.md`: a judgement table for the 40 ADRs from 0001 to 0045 that `harness/scripts/check-doc-reconciliation.mjs` reports as `UNRECONCILED-ADR` over the range from the 0.6.3 release commit to the integration HEAD (0017, 0021, 0022, 0031 and 0039 are not in that list).
- Per ADR: verdict (`checked, no change needed`, `amend`, `superseded`, `unclear`), one line of evidence (commits or files), and for every non-`no change` verdict the exact sentence and a proposed correction.
- Closing count: 22 no change needed, 15 amend, 1 superseded, 2 unclear.

## Why

Release preparation for 0.7.0. The final reconciliation record entry is written only for the frozen candidate commit; this review prepares the judgement behind it so the PO can see the list before any ADR text changes.

Criterion binding: AC-175 is the closest existing accepted criterion; the PRD and Spec are unchanged by this slice.

## Checks

- `c69-r2a-adr-reconciliation-review-0001-0045.check.test.mjs`: the patch exists, is non-empty, and touches only the review file.
- `check-doc-contracts.test.mjs` run in the slice clone (see the dispatch report for the count).

## Not changed / not proven

- No ADR, no `docs/adr/README.md`, and not `docs/doc-reconciliation.md` is edited: the amendments and the reconciliation entry are a separate, later slice.
- The review reads each ADR's English part in full and compares its decision sentences with the shipped files and history; it does not re-diff every governed path line by line, and runs no product test. Rows marked `unclear` (0016, 0043) name the question that decides them.
- The patch is a delta on c69, so it was checked with `apply --check` against the integration clone (exit 0), not against the repository HEAD.
