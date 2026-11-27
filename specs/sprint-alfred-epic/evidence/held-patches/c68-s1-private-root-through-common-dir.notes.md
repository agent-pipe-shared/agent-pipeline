# c68-s1 — every private-state join from a working-tree root resolves through the Git common directory, so a Git worktree finds the private state; handover-rotate keeps the index section's non-table lines (candidate 68, consumer finding 1)

Applies on the applied C67 chain at `fb93a9a69` (no other held patch is touched; the sixteen files are production and test files nobody else edits in this batch).
Criterion binding: AC-108 is the closest existing accepted criterion; the PRD and the Spec are unchanged.
PO tile: consumer finding 1 is delivered in C68; the PO accepted the design below (resolve the common directory only when `.git` is a file).

## What it changes

In a Git worktree `.git` is a pointer FILE, so a join from the working-tree root fails with ENOTDIR or reads nothing. Every filesystem join of the private-state directory from a working-tree root now uses one expression:
`dotGit = join(root, ".git"); gitDir = lstatSync(dotGit, { throwIfNoEntry: false })?.isFile() ? (resolveGitCommonDir(root) ?? dotGit) : dotGit;` and then `join(gitDir, "<private-state dir>", ...)`.
`resolveGitCommonDir` is the existing resolver (`lib/guard-dispatch-budget-core.mjs`; the pretool guard reuses the same-named one it already imports from `lib/po-key-directory.mjs`). No new resolver, no new file, no import of `worktree-lifecycle-support`.
A primary checkout (`.git` is a directory) takes the old join unchanged and spawns no extra git; an unresolvable common directory falls back to the old join, so every fail-closed and fail-open site keeps its behaviour.

Sites changed: `lib/pipeline-start-preflight-hooks-core.mjs` (`observeAntigravityHardEnforcement` run dir); `hooks/antigravity-start-hint.mjs` (the HEAD existence gate AND the private root; see finding 2); `lib/agy-start-hint.mjs` (governed check);
`scripts/model-role-bootstrap.mjs` (hook lock target); `hooks/antigravity-pretool-guard.mjs` (two bootstrap-marker joins, local `privateGitDir`); `hooks/guard-dispatch.mjs` (two `privateRoot` values of the failure description, local `privateStateRoot`);
`scripts/verify-evidence-producer.mjs` (same description); `scripts/check-private-identifiers.mjs` (pattern file); `lib/onboarding-continuity-c34-9.mjs` (pattern file); `scripts/handover-rotate.mjs` (extraction-acknowledgment marker).
Item (2), same file as handover-rotate: `buildArchivedHistorySection` keeps every non-table line of the existing index section (lines before the first table line above the table, all others under it after one blank line, blank edges trimmed). A table-only section is byte-identical (the existing round-trip cases pin it). The archive is unaffected: the index section is never a rotation target and rotated sections are copied verbatim.

## Cases (real `git init` + `git worktree add`, no hand-written pointer file)

- (a) `pipeline-start-preflight-antigravity-hard-enforcement.test.mjs`: the worktree observes the lock the primary checkout holds; a stale lock is still not observed.
- (b) `hooks/antigravity-start-hint.test.mjs`: a governed worktree arms the proof lock and pending barrier in the common directory, the pretool guard refuses a shell call with Mandatory Session Bootstrap and an admitted bootstrap read consumes the barrier. `hooks/antigravity-pretool-guard.test.mjs`: the same barrier read and consumed (shell call and native read of the pipeline-start skill) from a worktree.
- (c) `hooks/antigravity-start-hint.test.mjs`: `observeAgyStartHint` reports the worktree governed through the primary checkout's private state (and not governed without it), the primary still governed.
- (d) `scripts/model-role-bootstrap.test.mjs` (case MRB20, added at the END so MRB01-MRB19 keep their ids; the case-count pin 19 became 20): the primary checkout and the worktree observe the same hook lock; another session and a stale lock stay unobserved.
- (e) `scripts/handover-rotate.test.mjs`: the release-state line and a note above the table survive exactly once and stay in place, the archive does not hold them; the acknowledgment marker of a worktree is written under the common directory, read back by the primary checkout, and a rotation runs from the worktree.

## RED before the fix (run in the clone against the original code, before the first production edit)

- hard-enforcement `--name C68-S1`: tests 1, fail 1 (the worktree must observe the lock, actual false).
- start-hint `--name C68-S1`: tests 2, fail 2 (case c: governed, actual false; case b: the hook answers "no initialized Git control path yet" for a real worktree).
- model-role-bootstrap: tests 20, pass 19, fail 1 (MRB20, the worktree resolves the same private root).
- handover-rotate: the first new block failed (the release-state line must survive once, actual 0). The second block (worktree marker) was not reached in the RED run (top-level blocks); it is RED by construction (a mkdir under a pointer file fails) but was not observed red.
- pretool-guard case (b): GREEN on the original code (finding 1); it is a regression pin, not a RED case.

## Findings

1. For a REGISTERED worktree the Antigravity pretool guard already projects the input (M4b, `resolveNativeChildGovernance`: `workspacePaths` becomes repository root, then worktree), so its two marker joins already received the primary root and worked before; the original denies with Mandatory Session Bootstrap from a worktree. The pretool edit is defensive. The real blockers are the start hint and the preflight observer.
2. `hooks/antigravity-start-hint.mjs`: the `.git/HEAD` existence gate (not the private-root join) produced "no initialized Git control path" in a worktree and was the first failure; both now use the resolved Git directory. A directory with no Git yet keeps the message and creates nothing; a plain directory inside an enclosing repository is not armed through that repository (the resolver is only called when `.git` is a file).
3. Why not an unconditional resolver: `handover-rotate.test.mjs` fixtures are plain directories under the repository's own scratch folder; an unconditional resolver would have returned the enclosing repository's common directory and written acknowledgment markers into its private state.
4. The start-hint case (b) was adjusted once after the implementation: the fixture enrols the primary repository as well as the worktree, because the pretool guard governs a registered worktree as its parent repository (without it the guard rightly allows). No assertion was weakened.

## Not changed / not proven

- `scripts/codex-host-repository-init.mjs` (the briefed line about 724) is deliberately untouched: it runs `git init` itself, records the identity of its own `.git` as a DIRECTORY and anchors every rollback check on it (lines about 281, 304, 439, 568, 607, 675, 738-741), so a pointer-file `.git` never reaches it; the private root stays per-worktree by design there (stop condition reported, accepted by the coordinator).
- Out of scope, for separate briefs: `lib/onboarding-initial-answers-state.mjs` line 42 (joins the private root from the working-tree root); `lib/windows-authority-readiness.mjs` lines 132-142 assume `privateRoot` lies under `projectRoot`, so the guard-dispatch and verify-evidence-producer description changes are unproven on Windows for a worktree; `scripts/codex-critic-actual-fixture.mjs` line 229 (fixture); `hooks/guard-dispatch-budget.mjs` line 771 compares the common directory with `join(rootDir, ".git")` (a consistency check, not a private-root join). Comments, message texts and logical repository-relative refs were left as they are.
- Not proven: a test TMPDIR inside an enclosing repository; a real consumer run on Windows; the full Verify and the Critic batch review.
- `handover-rotate.test.mjs` was already above 1000 lines before this patch (it grew); production files stay below 1000 lines (guard-dispatch 923, pretool guard 922, verify-evidence-producer 815, handover-rotate 786).

## Checks

Recorded in the completion report of the dispatch (suite counts, kernel closure at exactly its 3 base violations, the check test).
