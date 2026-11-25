# Publication notes, reader course t7-release-070

Each report was compared with the reader's raw final message in the session
transcript (`scratch/c66/compare-report.mjs`, run 2026-11-25). The harness
line indentation of the hand-back was removed before publication.

| Report | Public sha256 | Raw sha256 | Difference |
| --- | --- | --- | --- |
| `phase-one/round-20261125a.md` | `b39c3e337e15fff41fc82804cd3644016feaabb900a1100ffa6e8781d9303b4a` | `dfdc641568339821e83fa07a95c635dd623a6d3c3a1a85f004c3eba958fc7f6d` | One trailing newline added at the end of the file; no other byte differs. The terminal record discloses it as `path-normalized` with this raw digest. |
| `phase-two/round-20261125a.md` | `955f2ecbb9115690da4a2d6c6a459acaca15e81342647e4009dda212e56a8e27` | `955f2ecbb9115690da4a2d6c6a459acaca15e81342647e4009dda212e56a8e27` | None (raw). |

The commit messages of both reports say "saved unchanged"; for phase one that
is true except for the trailing newline recorded here. The published file is not
rewritten, because the checker binds each report's single first publication.
