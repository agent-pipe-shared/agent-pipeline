# c69-i9 — the scratch cleaner never removes a clone whose object store a kept clone borrows

Apply order: this patch is a delta on the already delivered held patch c69c (base `13683866061a22c31055e2df1d8e3995f7c1398b` = repository state plus c69c). It does NOT apply to the real checkout until c69c is applied first; the clone check was `apply --check` on the c69c integration clone, exit 0.

Criterion binding: AC-239 is the closest existing accepted criterion; the PRD and the Spec are unchanged.

## What it adds

- `scripts/clean-repo-scratch.mjs`: `planScratch` records every kept directory (kept by name, excluded, younger than the limit, outside scratch). After the scan it reads `<dir>/.git/objects/info/alternates` of each kept directory
  (each non-empty, non-comment line is a path, absolute or relative to that `objects` directory), resolves it with `realpath`, and when it lies inside a planned entry moves that entry to `kept` with the reason
  `object store borrowed by <kept name>`. A moved entry is itself scanned, so a chain A -> B -> C keeps B and C when A is kept. A missing or unreadable alternates file, and a borrowed path outside every planned entry, change nothing.
  `sweepRepoScratch` (end of Full Verify) and the `plan`/`apply` CLI both call `planScratch`, so all three are protected. One sentence each added to the header's Scope and Safety lines.
- `scripts/full-verify.test.mjs`: four cases with real `git clone --shared` fixtures under a temporary root.

## Why

Measured 2026-11-28: `apply --keep-days 0.12` removed a 0.3 day old rehearsal clone while a younger integration clone borrowed its objects; that clone then failed (`unable to normalize alternate object path`, `unable to read tree`).
The same planner runs unattended after every Full Verify.

## Checks

- RED (before the production edit, against the original cleaner): 3 of the 4 new cases failed on the missing behaviour (borrowed clone planned for removal); the "borrower is itself planned" case already passed, as intended (it pins that nothing is widened or narrowed there).
- GREEN: `scripts/full-verify.test.mjs` in the clone: 24 of 24 pass, 0 fail, exit 0.
- Suite `scripts/full-verify.test.mjs`, new case ids (for the case-completion row):
  - `C69-I9 scratch: an old clone whose object store a younger clone borrows is kept with the borrowed reason`
  - `C69-I9 scratch: a chain old C <- old B <- young A keeps both B and C`
  - `C69-I9 scratch: an old clone borrowed only by another planned clone is still removed`
  - `C69-I9 scratch: a relative alternates line is resolved against the objects directory; borrowed paths outside the planned entries and unreadable files change nothing`
- Check file `c69-i9-scratch-cleaner-keeps-borrowed-object-stores.check.test.mjs`: patch exists, is non-empty and touches only the two files above.

## Not changed / not proven

- Nothing it kept before is planned now; no removal logic, `full-verify.mjs` or `test-home-cleanup.mjs` was touched.
- Quoted or escaped alternates lines (a path with unusual characters) are not decoded; git writes plain paths for `--shared` clones.
- Only `.git/objects/info/alternates` is read; a `.git` file (linked worktree) is not followed, and a borrow through other mechanisms (`objects/info/http-alternates`, reference clones' `--reference` use the same alternates file) is not otherwise handled.
- The cleaner's `apply` was never run against a real scratch folder; the full Verify run was not made.
