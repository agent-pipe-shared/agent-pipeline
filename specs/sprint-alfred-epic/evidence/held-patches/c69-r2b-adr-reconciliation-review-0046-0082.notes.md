# Held patch C69 R2B: review of ADR-0046 to ADR-0082 against the 0.7.0 line

State: targeted delivery green; independent Critic review, Full Verify and PO acceptance pending (batch gates, parent-owned).
Patch: `c69-r2b-adr-reconciliation-review-0046-0082.patch` (git diff --binary of the scratch clone, base 91dbd40898b9f029c575a2f720e2a5fd132b1219 to its HEAD). One new file: `specs/sprint-alfred-epic/plans/c69/adr-reconciliation-review-0046-0082.md`.

## What
A review table for the 37 `UNRECONCILED-ADR` findings numbered 0046 to 0082 (release range 0.6.3 release commit bca8f61571f8f6ce9bdae740bc1ecb11ca6dba6d to the C69 integration clone). One row per ADR with verdict, evidence and, for amend or superseded, the quoted sentence and the proposed correction, plus a closing count: 20 checked, 12 amend, 2 superseded, 3 unclear.

## Why
The doc reconciliation check reports these ADRs because their governed paths changed in the range. The final record entry in `docs/doc-reconciliation.md` is written only for the frozen candidate; this review prepares the judgement behind it. Source binding: AC-175 is the closest existing accepted criterion; the PRD and the Spec are unchanged.

## Not changed
No ADR, no `docs/doc-reconciliation.md`, no code, no test. The amendments are a separate, later slice once the PO has seen the list. Nothing was pushed or committed in the real repository.

## Not proven
- A `checked, no change needed` verdict means the Decision still matches the files named in its evidence; it is not a code audit of the governed modules, and sentences about runtime behaviour were not executed.
- Three ADRs (0057, 0077, 0081) are `unclear`; each row names the question that decides it.
- Several amend rows rest on one grep or one file line at the clone HEAD; the amendment slice should re-read the cited line before editing.
- No test suite or Verify run was made (a Full Verify runs separately). The check file asserts only that the patch exists and touches the one file.

## Order
The patch is a delta on the C69 integration chain and does not apply to the real checkout until c69 and its I1, I2 and I2B parts are applied. `git apply --check` was run against `scratch/agent-out/c69-int` and returned exit 0; against the real repository an exit 1 is expected.

## Commit message
`docs(plans): C69 R2B review of ADR-0046 to ADR-0082 against the 0.7.0 line for the reconciliation record`
