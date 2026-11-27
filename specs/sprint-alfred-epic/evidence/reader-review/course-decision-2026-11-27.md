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
   of `README.md`, `SETUP.md` and `docs/README.md`. Part of the second
   correction batch.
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

Every other standing or narrowed finding of round `20261125a` is either resolved
by a batch-one commit or still needs the second correction batch. The mapping
finding by finding is prepared next; no resolution, acceptance or adjudication
beyond the five decisions above is inferred.

No push, release, plan approval or guard override follows from this decision.
