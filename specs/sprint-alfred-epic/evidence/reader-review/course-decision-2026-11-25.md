# Reader-review course decision (2026-11-25): close the 2026-10-23 course, open the 0.7.0 release course

This records a documentation-owner (PO) decision. It is not a reader binding,
a finding disposition or a Reader verdict.

## Facts at decision time

- The 2026-10-23 course has used both regular paired rounds
  (`round-20261023a`, `round-20261023b`). Its phase-two report of round two
  carried 40 findings; their working disposition is
  `specs/sprint-alfred-epic/plans/reader-round-20261023b-working-disposition.json`.
- Under `harness/reader-review-protocol.md` only one optional, complete third
  round remained. A terminal v2 record for that course would have to list every
  covered-document or input commit between round two and the next reviewed
  state as its correction batch; there were 288 such commits at `fe6adfa5a`,
  and the checker bounds a batch at 32 commits. The course could therefore close
  only through a third round that needs no edit at all.
- The covered documents changed substantially through candidates 30 to 66
  after round two, so a fresh complete review of the current docset is the
  meaningful release evidence.
- The capability inventory, a bound Reader input, changes with every
  derived-files refresh (`sourceBaseline` follows HEAD) and with the 0.7.0
  version freeze; the final reviewed state must therefore be the frozen release
  candidate, with no derived refresh after it.

## Decision

1. The 2026-10-23 course is closed without a binding and is treated as a
   historical course, as the 2026-09 course was on 2026-10-23. Its four reports
   stay byte-unchanged. The checker's historical-report list in
   `harness/scripts/doc-reader-terminal-binding.mjs` gains these four reports
   (a held change for the PO apply, with its pin test).
2. A new course, `t7-release-070`, starts now under feature `sprint-alfred-epic`:
   round one is a complete two-stage review of the current committed docset;
   its corrections run alongside the remaining greenfield fixes; round two
   reviews the frozen 0.7.0 candidate (complete or, where eligible, delta).
   The 2+1 bounds of the protocol apply to this course unchanged.
3. Findings the previous course left open are carried forward and must be
   resolved or explicitly accepted within the new course:
   - round-two finding 8 (Antigravity global-install route): the route was
     documented in `e1ad8d7c0`; the new round-one readers judge it afresh.
   - round-two finding 41 and round-one findings 57 and 64 (governance
     classification and the inventory capability prepared under K125): no
     resolution commit was found; open.
   - round-two finding 49 (source of an approved policy pack) stays an
     accepted gap by the PO decision of 2026-10-23.
   Every other finding of that working disposition is resolved, declined by
   phase two or accepted by an earlier PO decision; none is re-opened here.

No push, release, plan approval or guard override follows from this decision.
