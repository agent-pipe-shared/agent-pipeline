# Reader-review course decision (2026-11-27): dispositions for course `t7-release-070`, round `20261125a`

This records documentation-owner (PO) decisions taken in tiles on 2026-11-27,
plus the owner acceptance of 2026-11-25 that until now was recorded only in the
handover (archived in `docs/state-archive/2026-11-27--candidates-65-to-66x.md`).
It is not a reader binding, a terminal owner record or a Reader verdict. The
course decision of 2026-11-25 (`course-decision-2026-11-25.md`) stays
byte-unchanged and remains in force.

## Facts at decision time

- Round one of the course (`phase-one/round-20261125a.md`,
  `phase-two/round-20261125a.md`, reviewed commit `38bf672a1`) carries 83
  findings: 75 judged by phase two, 8 new phase-two findings (76 to 83).
- Correction batch one landed as `af6a0c813`, `2bd9bb2e0`, `ad551a122`,
  `f760dda74` and `6f78d650d`. At `460fc51ec`, 13 commits touched a covered
  document or a bound Reader input since the reviewed commit; a correction
  batch is bounded at 32 commits.

## Decisions

1. **Finding 60** (narrowed: the generated `docs/enforcement.md` links hook files
   under `plugins/pipeline-core/hooks/` that a consumer does not have). Fixed in
   the generator `generate-enforcement-doc.mjs` in candidate 68: the hook paths
   become code text naming the installed plugin instead of repository links; the
   manifest hash table stays. Not a hand edit of the generated page.
2. **Phase-two declines 7, 14, 23, 37, 39 and 59** are adopted as `adjudicated`:
   nothing changes for them, and each is bound with one literal quote from each
   report as `harness/reader-review-protocol.md` requires.
3. **Finding 80** (newcomer path order): Usage ("From an idea to the
   implementation phase") is read before `PIPELINE_FLOW.md` in the newcomer path
   of `README.md`, `SETUP.md` and `docs/README.md`. The mapping below found this
   order already in place through batch-one commits `ad551a122` and `f760dda74`
   (`README.md:19`, `SETUP.md:14`); the decision confirms it.
4. **Findings carried from the 2026-10-23 course** (decision 3 of
   `course-decision-2026-11-25.md`):
   - round-two finding 41 and round-one finding 57 (governance classed
     `docs/usage.md` and `docs/overview.md` as `compatibility-redirect`):
     resolved before this course; at `38bf672a1` both are classified
     `public-user` / `maintained` in `governance/observation-doc-governance.json`.
   - round-one finding 64 (the README anchor
     `capability-architecture-adoption-and-fitness` had no inventory
     capability): resolved before this course; the capability
     `architecture-adoption-and-fitness` is present in
     `docs/product-capability-inventory.json` at `38bf672a1`.
   - round-two finding 8: judged afresh by the new round, as decided on
     2026-11-25.
5. **Owner acceptance of 2026-11-25, recorded here:** findings 67 (the
   maintainer completion report stays in the reviewed set) and 76 (the
   reviewed set includes that report although governance classes it
   maintainer / review-candidate) are accepted by the documentation owner for
   this course.

## Still open after this decision

A read-only mapping of all 83 findings against the five batch-one commits
(diffs plus checks at HEAD, 2026-11-27) gives:

- changed as asked by a batch-one commit (70): 1-6, 9-13, 15, 17-22, 24-36,
  38, 40-49, 51-58, 61-66, 68-73, 75, 77-83 (commit per finding: `af6a0c813`
  usage, `2bd9bb2e0` flow, `ad551a122` front door, `f760dda74` SETUP,
  `6f78d650d` reference pages and onboarding);
- declined by phase two (6): 7, 14, 23, 37, 39, 59 (decision 2);
- untouched (3): 60 (decision 1), 67 and 76 (decision 5);
- partly addressed, the phase-two remainder still visible at HEAD (4):
  - 8: `GEMINI.md` still carries the install refresh paragraph that duplicates
    SETUP; it is text-pinned by the agy-imported pin test;
  - 16: `docs/v3-consumer-onboarding.md` (about lines 47-58) still retells the
    consent that SETUP step 0 holds in full;
  - 50: the size rules stay in `docs/usage.md` (marked "In the `0.7.0` line",
    moved to the end) instead of moving to an architecture-controls page;
  - 74: the kickoff apply contract is shortened but still in the onboarding
    guide; the reader asked to retarget the row link first, then move it.

PO tiles on the four partial findings (2026-11-27, second round):

6. **Finding 8:** the `GEMINI.md` refresh paragraph shrinks to the SETUP link;
   the agy-imported pin test that quotes it changes with it (held route).
7. **Finding 16:** the onboarding guide's consent retelling shrinks to a pointer
   to SETUP step 0; the step 0 link the install test pins stays.
8. **Finding 50:** accepted by the documentation owner; the size rules stay in
   `docs/usage.md`, marked "In the `0.7.0` line" and placed last, so they stay
   inside the reviewed set.
9. **Finding 74:** the kickoff apply contract moves to
   `docs/onboarding-recovery.md`; the `kickoff-required` row link is retargeted
   first.

The mapping is mechanical: it records whether the asked change is present, not
whether a reader would now be satisfied. A `resolved` status in a later
disposition still names its batch commit per finding; nothing here is a
disposition entry, an acceptance or an adjudication beyond the five decisions
above.

No push, release, plan approval or guard override follows from this decision.
