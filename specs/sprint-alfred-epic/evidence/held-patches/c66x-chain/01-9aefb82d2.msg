fix(reader): C66 list the closed 2026-10-23 reader course as historical

- PO decision 2026-11-25 (specs/sprint-alfred-epic/evidence/reader-review/
  course-decision-2026-11-25.md): the 2026-10-23 course used both regular
  rounds and could no longer close (288 covered commits since round two
  against the 32-commit batch bound); it closes without a binding.
- HISTORICAL_READER_COURSE in doc-reader-terminal-binding.mjs gains its four
  reports, digest-bound and byte-unchanged, so the new 0.7.0 release course
  t7-release-070 can close through a terminal v2 record beside them.
- The pin test lists six historical rounds; its fixture's current-course
  round ids move to 2026-11-25 so they no longer collide with the listed ids.

AI-Assisted: true
Dispatch: stage-0 (elephant)
