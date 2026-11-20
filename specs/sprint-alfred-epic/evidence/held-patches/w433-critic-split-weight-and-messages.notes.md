# w433 — the Critic splitter weighs a part by lines; the split-merge refusals name the route that runs today (candidate 33, slice C33-FR3)

Applies on the candidate 33 chain B to J (the patch is the diff of one clone commit against the clone HEAD of that chain). Criterion binding: AC-108 is the closest existing accepted criterion (the split of a review
range too large for one Critic, G20-72); the PRD and the Spec are unchanged. Findings: `specs/sprint-alfred-epic/plans/c33/po-topics.md` rows T20 (1), (3), T23 (1) and a consumer session note (items 1b, 1c).

## What it changes

- `lib/critic-split.mjs`, new exported figure `SPLIT_MAX_PART_LINES = 1000` and the helper `pathLines` (one `git cat-file --batch` for the reviewable paths at the candidate commit). `buildCriticSplit`,
  `cutByDirectory` and `packSmallGroups` now bound a part by the total line count of its files as well as by `SPLIT_MAX_CHANGED_FILES`:
  - a group that is above either bound is cut along directories, and the files of one directory are chunked greedily until the next file would exceed the file count or the weight;
  - neighbouring pieces and small groups are packed together only while both bounds hold;
  - a single file above the weight bound stays alone in its own entry (a file is never cut, and a one-file group keeps its module id);
  - a deleted path, a path with a line break in its name or an unreadable repository weighs 0, so those fall back to the file-count bound alone.
  The split object gets no new field and no schema changes (`maxChangedFiles` stays); `admit` and the finalizer rebuild the identical object because the weights are read from the candidate commit.
- Why 1000 and how it was chosen: the Critic has `dispatchWorkingCap(100) = 85` working calls and hands back at the checkpoint (call 68). The count bound of 28 files assumes 2 reads per file, so 8 fixed + 2 x 28 + 4 reserve is
  exactly 68: a part of 28 files has no slack, and any heavy file that needs a third read tips it. The measured failure is one part of 28 integration test files with more than 1,000 lines: three fresh Critics ended at
  the checkpoint with a headroom of 10 calls. The figure is that observed weight, so that part is cut and a part of ordinary small files (far below 1,000 lines) is not. It is one observation, not a distribution; recalibrate
  the one constant when another part is measured.
- `scripts/critic-split-merge.mjs`: the `CSM-CHILD-MISSING` message of the packet route no longer says "Send that Critic this reason so its corrected final message counts" (the budget guard refuses every resume message that is
  not the generated grant text, `DISPATCH-BUDGET-CRITIC-RESUME-NOT-GENERATED`). It says that a returned Critic cannot be sent a correction, that the runnable route is a fresh Critic for each missing entry with its unchanged
  briefing, and that `approve-critic-acknowledgement` applies only when the packet holds no Source return at all (`session-critic-finalizer.mjs`, `splitOriginGate`), so no acknowledgement closes a partial round. The hand-fed
  route (`--split`/`--child`) keeps its message byte-identical. Text only; no resume route is built.
- `lib/critic-split.mjs`, `CSM-CHILD-OUT-OF-SCOPE`: the repair now says that a repeat inside the packet is a duplicate (`CSM-CHILD-DUPLICATE`) and names the exit, `session-critic-finalizer.mjs release` and a new round with a new
  packet id, in which the Critic of the owning entry takes the finding.

## Tests

- New `lib/critic-split.test.mjs` (4 cases, a temporary Git repository each): the figure is exported; a 40-file x 80-line range is cut so that no entry is above the weight bound unless it is one file, disjoint and covering, deterministic;
  a light range (40 files x 5 lines) is cut exactly as the count bound alone cuts it (28 + 12); a file above the bound stays alone and a deleted path stays covered. RED against the unchanged code first (constant undefined, heavy file shared its entry).
- `scripts/session-critic-finalizer.test.mjs`: two new cases (missing-child route, out-of-scope exit) and one existing case restated in place (C23, the assertion `Send that Critic this reason` became `start a fresh Critic for each missing entry
  with its unchanged briefing` plus a negative assertion): the message text is what this item changes; every other assertion of the case is unchanged. RED against the unchanged code first (3 red of 132).

## Checks (each run in the slice clone with a private temporary directory, one suite at a time)

- `lib/critic-split.test.mjs`: 4 of 4 (RED before: 3 of 4 failed). `scripts/session-critic-finalizer.test.mjs`: 132 of 132 (RED before: 3 failed, 129 passed).
- `scripts/critic-dispatch-preflight.test.mjs` (the suite that exercises `buildCriticSplit` through the preflight): 124 of 125; the one red case, `CDPF100` (coverage advisory readers copied into `review-admission-read` against
  `scripts/dispatch-record-write.mjs`: "physicalRoot not found"), pins two files this patch does not touch (`physicalRoot` is imported from `lib/dispatch-record-write-core.mjs` by that script, an earlier chain moved it), so it is not caused by it; it was not run against the clone base.
- `lib/guard-maintenance-window-kernel-closure.test.mjs` 1 of 1, `scripts/installed-bootstrap-import-closure.test.mjs` 1 of 1, `lib/git-hook-runtime-snapshot.test.mjs` 8 of 8. Kernel list entries needed: none (no new lib file; `critic-split.mjs`
  gains only `node:child_process` calls it already imports).
- `w433-critic-split-weight-and-messages.check.test.mjs` in the real repository: 3 of 3 (patch non-empty, touches only the write list, `git apply --check` exit 0).
- Not run: the other suites that import `critic-split.mjs` indirectly (`close-coordinator-audit-lifecycle`, `prepare-dispatch`, `generate-runbook`, `cli-help`, `dispatch-policy`, `guard-lifecycle-ready`), `critic-source-return` suites and the full Verify.

## Not changed / not proven

- A range that fits the file-count bound (at most 28 files) is still not split even when heavy: the trigger of the split is unchanged. A heavy unsplit range is the same failure; widening the trigger changes when a round splits at all, which this item did not name.
- `critic-dispatch-preflight.mjs` still briefs a part with a tool budget from its file count (`criticToolBudget`) and `criticSizing` reports `aboveBound` by file count only; the weight is not shown there.
- `CSM-CHILD-INVALID` still says "resume that Critic and have it return its verdict again": its text is pinned by an existing case (C21B) and no item of this slice named it; it names the same refused resume route and should get the same correction in its own slice.
- No resume route is built (separate slice, PO decision). No new status value, schema, writer or gate.
- Needs PO decision (recommendation): the figure `SPLIT_MAX_PART_LINES = 1000`. The only evidence is "more than 1,000 lines" on a part of 28 files, an open-ended lower bound, and the consumer note gives no per-file figure. 1,000 lines over
  28 files is about 36 lines per file, so any part of ordinary test files (hundreds of lines each) is cut now. Consequences: a typical round needs more Critics; every file above the bound gets an entry of its own; `SPLIT_MAX_ENTRIES` (256)
  is reached sooner, and a range that needs more is refused by the preflight before anything is reserved (it prints the reason and the range, not a lines figure); a packet admitted before this patch rebuilds a different split at finalize
  if its range was heavy; `pathLines` falls back to weight 0 when Git times out or overflows its buffer, which yields a different valid split rather than a failure. Recommendation: measure the lines of the next few split parts that
  do and do not reach the checkpoint and set the one constant from them (a figure of 3,000 to 4,000 would likely keep the 36-lines-per-file small parts together and still cut the observed failure only if its real weight was above it).
  No test uses realistic file sizes beyond the 80-line fixture.
- The weight cut gives each half its own budget but does not make a heavy part fit by itself: `critic-dispatch-preflight.mjs` still briefs a part with `criticToolBudget(entry.paths.length)` (2 reads per file regardless of lines). A real fix
  changes that function's input to the weight too; `critic-dispatch-preflight.mjs` is outside this slice's write scope, so that change is named here and not made.
- The refusal wording of the missing-child message is scoped to where the budget guard refuses the resume (the Claude SendMessage resume); the C23 cases show a corrected return of the same child still counting on the other runners. The fresh-Critic route is true everywhere.
- The finalizer suite was moved to the background by the shell wrapper after 180 s on each run (it takes about 3.5 minutes); no second copy was started while it ran.
- The new test file `lib/critic-split.test.mjs` is not yet in the Verify suite list (`harness/verify-suites.json` is a protected path): it needs registration by the Coordinator.
- The weight figure is one observation. No full Verify run was made.
