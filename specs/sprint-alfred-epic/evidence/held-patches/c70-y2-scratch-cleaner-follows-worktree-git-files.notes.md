# c70-y2 — the scratch cleaner follows `.git` files and decodes quoted alternates lines

Apply order: this patch is a delta on C70 waves 1 to 6, Q and the ADR-0056 T1 addendum (base `ec51e5134e40114c7093765a09dc84208c1222a3`). It does NOT apply to the real checkout until those are applied first (and c69-i9 before them); the clone check was `apply --check` on the C70 integration clone, exit 0.

Criterion binding: AC-264 is the closest existing accepted criterion; the PRD and the Spec are unchanged.

## What it adds

- `scripts/clean-repo-scratch.mjs`:
  - A kept directory whose `.git` is a FILE (`gitdir: <path>`, relative to that directory) is followed to its git dir. When the git dir has a `commondir` file (linked worktree) the common dir is used, otherwise the git dir itself (separate git dir).
    The common dir is itself treated as a borrowed store (a planned clone that holds it is kept), and its `objects/info/alternates` are read and followed (chains work as before).
  - Alternates lines are decoded as git does: a line starting with `"` is a C-style quoted path (`\a \b \f \n \r \t \v \\ \"` and `\ooo` octal bytes, UTF-8 result). A malformed quoted line is ignored.
  - A planned directory whose `.git` is a file that cannot be read or has no `gitdir:` line, or whose `.git` is neither file nor directory, is moved to `kept` with the reason `unreadable or malformed .git file` (fail safe).
  - Header Scope line extended by one sentence. No removal logic changed; nothing kept before is planned now.
- `scripts/full-verify.test.mjs`: five cases (real `git worktree add` / `git clone --shared --separate-git-dir` fixtures under the temporary root).

## Why

Carried from candidate 69 (I9 notes, "not proven" lines): a kept linked worktree or separate-git-dir clone, or a quoted alternates line, still let the cleaner delete an object store a kept directory depends on.

## Checks

- RED (before the production edit): all 5 new cases failed on the missing behaviour (planned for removal / wrong reason); the 24 earlier cases passed.
- GREEN: `scripts/full-verify.test.mjs` in the clone: 29 of 29 pass, 0 fail, exit 0.
- New case ids:
  - `C70-Y2 scratch: a kept linked worktree whose common dir borrows from an old clone keeps that clone`
  - `C70-Y2 scratch: a kept linked worktree keeps the old clone that holds its common dir`
  - `C70-Y2 scratch: a kept directory with a separate git dir (.git file, no commondir) follows that git dir's alternates`
  - `C70-Y2 scratch: a quoted alternates line (C-style escapes, octal bytes) is decoded as git does`
  - `C70-Y2 scratch: a planned directory with an unreadable or malformed .git file is kept and reported; a kept .git file that points nowhere changes nothing`
- Check file `c70-y2-scratch-cleaner-follows-worktree-git-files.check.test.mjs`: patch exists, is non-empty and touches only the two files above.

## Not changed / not proven

- No git process is spawned; decoding is done in the script. `objects/info/http-alternates` is not handled.
- "Reports it" for a malformed `.git` file is the `kept` reason line in plan output; a kept (borrowing) directory with a malformed `.git` file cannot be classified and gives no extra line.
- A kept `.git` file pointing at a missing git dir changes nothing (tested).
- The cleaner's `apply` was never run against a real scratch folder; the full Verify run was not made.
