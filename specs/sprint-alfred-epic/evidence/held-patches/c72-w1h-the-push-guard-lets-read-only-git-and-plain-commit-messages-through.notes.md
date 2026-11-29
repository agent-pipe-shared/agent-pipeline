# c72-w1h — the push guard admits more read-only object queries and a literal `$` in a plain commit message (candidate 72, slice W1-H)

Closest existing accepted criterion: AC-264 (fresh bounded attempt, its Spec text unchanged). The PRD and the Spec are unchanged. Intake rows C30 (push part) and C4.

## What it changes (hooks/guard-push-part-1.mjs, second-stage proof `provenNonPushMarkerCandidate`)

- `git rev-parse` of several revision operands, each ending in exactly `^{tree}` (`A^{tree} B~1^{tree}`), is one proven plain read (the one-operand form without `~` was admitted before). An operand that starts with `-`, a brace group with a comma (`^{tree,commit}`) or anything after the chain still fails the proof.
- `diff-tree` joins the subcommand set of the proof (`git diff-tree -r "HEAD^{tree}" HEAD`, `--format='%h (%s)'`).
- Inside double quotes a `$` that starts no expansion is data: before a space or the closing quote, and `$5`, `$?`, `$$`, `$#`, `$@`, `$*`, `$!`, `$-`. So `git commit -m "costs $5 (approx)"` is admitted. `${`, `$((`, `$'`, `$(` with a push body and a backtick body stay as before.
- Tests: `hooks/guard-push.test.mjs` block "C72 W1-H": W1H-A01..A14 admitted, W1H-R01..R19 refused.

## RED first (run against the unchanged base, full push suite)

Red on the base: W1H-A01, A02, A03 (multi-operand / `~` tree reads), A05, A06 (`diff-tree`), A08..A12 (`$5`, bare `$`, `$?`, `$$`). Green controls on the base: A04, A07, A13, A14. Every refused case (R01..R19) was already refused on the base and is unchanged.
Already green on the base (the "RED today" comment above the PGM-A* block is stale): all of PGM-A01..A27, so the plain `-m` with `( )`, `{ }`, a backtick or a `$NAME` was admitted before this patch.

## Negative cases: verdicts before and after (guard-push alone, unchanged by the patch)

Refused with exit 2 before and after: `git commit -m "$(git push ...)"`, a push in a backtick pair, `git commit -m x <(git push ...)`, `git rev-parse HEAD; git push ...`, `bash -c 'git push ...'`, `git log --format='%h (%s)' | sh`, `git -c "alias.x=!git push ..." x -- "(x)"`, a push hidden in `"costs $5 $(git push ...)"`, `diff-tree` with a push substitution or a chained push.
Briefing shapes that guard-push alone never refused (exit 0 before and after, not changed, no guard-push code reaches them): `git -c alias.x='!git push ...' x` (no marker, so `commandIsGitPush` in `lib/git-cmd.mjs` does not classify it) and `git log --format=%H | sh` (no marker, no push word). They are refused or not by the other guards of the union; this is reported as a briefing defect, not pinned.

## Not changed / not proven

- Contradiction named, not resolved: the briefing asks that unquoted `rev-parse <rev>^{commit}` and `cat-file` (and by the same logic `show`, `diff`, `ls-tree` with an unquoted `^{tree}`) are admitted. Two existing cases pin the opposite: PG-K153-07b (`git rev-parse HEAD^{commit}`) and PG-K153-07c (`git cat-file -p HEAD^{tree}`) in `hooks/guard-push.test.mjs`, and the comment above `REV_PARSE_TREE_READ_RE` ("exactly this one read", PO decision 2026-11-09 CGR-08). Flipping them weakens an existing case, so this patch leaves them. The quoted forms (`"HEAD^{commit}"`) were admitted already. Needs a decision: either the two pins are restated by the owner, or the briefing item is dropped.
- The push restatement route (`HGO-NARROWER-PUSH-DESTINATION-REQUIRED`, "restate the push as one plain `git push ...`") is produced by `lib/human-guard-override-c34-3-core.mjs` (about lines 475 and 510-519: it plans a push recovery whenever `commandIsGitPush` is true for a denied command, with no check that the git subcommand is `push`). It is outside the write scope; the guard-push refusal text (`guard-push.mjs` about 519-536) only says "Instead: commit with `git commit -F ...`" and was not changed. A follow-up there is needed so a refusal of a non-push subcommand offers no push route.
- Backslash, non-ASCII, `${`, `$((`, `$'` and a newline in a message stay unproven; the file route `git commit -F` remains for those.
- The suite grows by 33 cases: a case-completion row is needed for `hooks/guard-push.test.mjs`.
