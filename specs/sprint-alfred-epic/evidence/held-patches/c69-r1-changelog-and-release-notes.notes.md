# c69-r1 — the CHANGELOG [Unreleased] section and the 0.7.0 release notes draft reach candidate 68 (candidate 69, slice R1)

Apply order: this patch is a delta on the already delivered held patch c69 (`1f78392a5...` is the repository state plus c69). `git apply --check` against the real repository HEAD fails by design; against the integration clone with c69 applied it exits 0. Apply c69 first, then this patch.
Criterion binding: AC-175 is the closest existing accepted criterion; the PRD and the Spec are unchanged.

## What it changes

1. `CHANGELOG.md`, `[Unreleased]` only: the intro now says the section accumulates the scope through Candidate 68, names the Candidate 65 Full Verify (`1,239 / 1,239` on `b7ff07ea1`) as the last clean full count and says the Candidate 68 Full Verify is pending. The sentence that lists the remaining release qualification steps is kept. 24 new bullets: 9 under Added, 8 under Changed, 7 under Fixed, covering Candidates 66, 66x, 67, 67B to 67F and 68.
2. `specs/sprint-alfred-epic/plans/release-notes-0.7.0-draft.md`: a new Highlights subsection "Candidates 66 to 68: what a user notices", five new limits under `Known limits and host limits` plus the deferred ADR drafts A6, X6 and X7, and two new lines under `Evidence and acceptance status` (what is still open after Candidate 68; the last full count). Headings and the draft marker are unchanged.

## Why

The section stopped at Candidate 65 and one Candidate 66 entry; the draft was older. State, archive and per-slice notes record the later work.

## Status words

No bullet uses `exercised`: no listed source records a live consumer or greenfield run of a Candidate 66 to 68 change. `Wired.` is used only where a hook or entry point calls the change. The Critic review is suspended by a PO decision; no bullet says Critic-reviewed.

## Not changed

- No `[0.7.0]` heading, no date, no tag or publication claim, no manifest change. Nothing below `[Unreleased]` was touched.
- Internal items left out on purpose: kernel closure (D16), module split attempt details, test helpers, Elephant integration commits, runner timing script, `happy-path.md` trimming.
- The 16 reviewed documents are outside the write scope and untouched.

## Not proven

- Every claim comes from the state file, the two archives, the C68 plan files and the per-slice notes; none was re-run. The Candidate 68 Full Verify, the second T7 reader round, the Critic or ADR-0110 disposition and the PO acceptance are open.
- The C66 ADR numbers (0119 to 0125) are read from the archive and the slice notes; the C68 decisions are cited as drafts, numbered at acceptance.
- Left out because sources are partial or only describe internal work: the F2(a) record and binding beyond "built, partial", the `critic-split.mjs` wildcard gap (named only in the notes), the C66 Codex launch (WP-6, off by default) and the C66 Antigravity admission changes (WP-12); a reader may add them if wanted.
- Needs a file outside the write scope: none.

## Checks

Run in the clone `scratch/agent-out/c69-r1`, one at a time, all exit 0: `check-doc-contracts` 81 of 81, `check-consumer-safe-paths` 9 of 9, `check-artifact-lifecycle` 1 of 1. `c69-r1-changelog-and-release-notes.check.test.mjs` 2 of 2 (RED before the patch existed: 2 of 2 failed on a missing patch file).
