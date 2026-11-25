# c66-dr — the design readiness course ends after a pass unless the documents changed

PO decision 2026-11-25. Criterion binding: AC-175 is the closest existing accepted criterion; the PRD and the Spec are unchanged.

**Apply order:** this patch is a delta on the held patch c66b (it edits the same files) and applies only after c66b. It does not apply to a checkout without c66b; the slice check ran `apply --check` against a clone that held c66b (exit 0).

## What it adds

- `lib/design-review-receipt.mjs`: `createDesignReviewReceipt` refuses a round after a previous receipt whose verdict is `pass` when the PRD, Spec and companions equal the previous receipt's bound sources, with the new typed code `DRR-COURSE-COMPLETE`. A round after a pass with any changed bound document (PRD, Spec, a companion digest, an added or removed companion) stays admitted as a delta. `DRR-DELTA-UNCHANGED` still answers an open-findings round over unchanged documents. The round cap of 3 (`DRR-ROUND-CAP`) is unchanged and stays the ceiling; the receipt schema and the signed design-approval binding are untouched.
- `lib/design-review-briefing.mjs`: `buildDesignReviewBriefing` returns `DRR-COURSE-COMPLETE` (message names `submit-plan`, then `present-plan` with every receipt so far) instead of briefing another round over unchanged documents after a pass.
- `scripts/design-review-receipt.mjs`: the refusal message names the next step (`submit-plan`, `present-plan` with the receipts of the chain). New flags on `create` for toil sweep T3: `--stage` and repeated `--answer <path>`. One call writes the receipt, runs `git add --` on exactly the receipt, its bound report and the named answer files, and prints `staged` plus the one `commitCommand` (a plain `git commit -m ... --trailer "AI-Assisted: true" --trailer "Dispatch: design (elephant)" -- <paths>`). Answer files are checked before the receipt is written, so a refused answer leaves nothing behind. `--answer` without `--stage` is `DRC-USAGE`; a failed `git add` is `DRC-STAGE-FAILED`.
- `skills/pipeline-start/references/design-course.md`: documents the course as complete after a pass and the one-call stage.
- Tests: three cases in `lib/design-review-receipt.test.mjs` and three in `scripts/design-review-receipt.test.mjs` (pass over unchanged sources at rounds 1 and 2, each kind of change stays admitted, cap stays, briefing refusal, staging exactly the named files, no staging without `--stage`).

## Why

In the Claude greenfield run rounds 2 and 3 both returned pass on unchanged questions-only state. In the Antigravity run about 20 small stage/hash/commit steps around the readiness rounds cost 26 minutes net of main-agent ceremony.

## RED before the change (inside the clone, original code)

`node scratch/agent-out/test-in.mjs scratch/agent-out/c66-dr plugins/pipeline-core/lib/design-review-receipt.test.mjs`: exit 1, 86 tests, 85 pass, 1 fail:
`C66-DR: a round after a PASS over unchanged documents is DRR-COURSE-COMPLETE ...` with `actual code: 'DRR-DELTA-UNCHANGED'`, `expected code: 'DRR-COURSE-COMPLETE'`. The "changed documents stay admitted" and "open round keeps DRR-DELTA-UNCHANGED" cases passed already against the original code (they pin behaviour that must not regress).

## Checks (GREEN, in the clone)

- `lib/design-review-receipt.test.mjs`: 86 of 86 pass, exit 0.
- `scripts/design-review-receipt.test.mjs`: 60 of 60 pass, exit 0.
- `apply --check` of the patch on the c66b clone: exit 0.

## Existing cases re-pointed (justified)

Four existing cases (three U2-12 cases in the lib test, "a delta over unchanged sources is refused..." in the script test) used a PASS receipt as the previous round and expected `DRR-DELTA-UNCHANGED`. Under AC-175's course-end rule that fixture now yields `DRR-COURSE-COMPLETE`. Their previous receipt was changed to an open-findings round so they keep pinning the unchanged-sources rule unchanged; the PASS-previous behaviour is pinned by the new cases.

## Not changed / not proven

- Commits are not made by the script: there is no sanctioned Pipeline-owned commit route for these files, so it stages and prints the one command.
- `scripts/pipeline-state-c34-12.mjs` is unchanged: its `design-review-open` gate passes on a `pass` receipt already, and the repair text for open findings lives in `lib/implementation-entry-gate.mjs` (outside the scope).
- `present-plan` binding, `DESIGN_REVIEW_POLICY_ROUNDS`, the receipt schema: untouched.
- The coordinator script `design-course-coordinator.mjs` was not changed.
- The full Verify run was not made; no other suite besides the two named above was run.
