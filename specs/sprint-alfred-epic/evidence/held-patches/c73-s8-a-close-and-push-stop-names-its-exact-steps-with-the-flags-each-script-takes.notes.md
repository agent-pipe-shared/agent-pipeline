# c73-s8 — the close and push stops name their exact steps with the flags each script takes (candidate 73, slice S8)

Order: a delta on the integration state c73-int2 (C72b + S1, S1b, S2, S3, S5a, S5c, R2, S4b, S4a, S4c, S5b, S5d, S6 + int stage-0 46df07859). It does NOT apply to the repository root until c73-int2 is
applied first; `git apply --check` against that state is exit 0. Criterion binding: AC-264 is the closest existing accepted criterion; the PRD and the Spec are unchanged.
Source of the findings: greenfield 2026-11-30 (Codex and AGY transcripts, evidence E1-E5 of the C73 S8 evidence note).

## What it adds

- E1: the CLOSE-CLEANUP stop (and the `next` of an uncertain cleanup receipt) is one pure text, `closeCleanupStopText` (lib/close-cleanup-receipt.mjs), fed by `cleanupStopText` (close-coordinator-support.mjs).
  It names, in order: (1) the other session descriptors read in process with the read-only orphan-archive plan (`planOrphanDescriptorArchive`): an orphan of THIS runner gets the exact
  `session-cleanup.mjs archive-orphan --repo <root> --session-descriptor <id> --expected-descriptor-sha256 <sha> --by "<operator>" --reason "<reason>"` line, an orphan of another runner and any other refusal are named and not archived,
  a live session is named live and never archived, the closing session's own descriptor is left out; (2) `node <plugin>/scripts/close-coordinator.mjs write-cleanup-receipt --root <root> --lifecycle <id>`; (3) the identical rerun
  (finish-feature's repair appends its exact command after the refusal). `--by` stays a placeholder (EL-36). Nothing is archived or written automatically; an unreadable listing falls back to the `status --repo <root>` command.
- E2: `session-cleanup.mjs` takes `--root <path>` as an exact alias of `--repo` (one argv normalisation ahead of all three grammars; both given and different is refused naming both). The usage names it once.
  The file stays at 998 lines (three multi-line imports were folded to make room).
- E3a: `lib/gh-cmd.mjs`: `node <dir>/push-init.mjs ... --transport-reference "!gh auth git-credential"` classifies `none` beside a plain `"$NAME"` / `"${NAME}"` (as it already did with an absolute root). The exemption is one whole-command proof:
  one line, `node` plus a script named push-init.mjs, plain words / single quotes / double-quoted spans with only plain variables, exactly one spaced `--transport-reference` whose value has no `$` and no gh marker; the value is then
  replaced and the rest classified as always, so every other gh word beside a substitution, a second command, a wrapper, another script and a value that reaches `gh pr ...` stays DELIVERY-GH-UNCLASSIFIED (pinned).
- E3b: `lib/human-guard-override-c34-3-core.mjs`: a denied command that the shell-shape classifier only calls a push CANDIDATE (a `$PWD` beside a git word, a prose heredoc naming push-init and guard-push) and whose text holds no push verb
  (quotes and escapes read through) skips the push route and falls to the generic one. Measured mechanism: `commandIsGitPush` is fail-closed, `pushRecoveryTarget` answers `undetermined` for a non-git head or a composed shape, which printed
  HGO-NARROWER-PUSH-DESTINATION-REQUIRED. Every existing destination pin stays; `git push $REMOTE ...`, `git p\ush ...`, a `-c alias.p=push` push and a push composed with a heredoc keep the destination route.
  The marker rule also runs over every argument, so `--transport-reference gh pr merge 1` (and its `"$PWD"` twin, and `"gh" api x`) stay refused as before.
  When the closing session's own descriptor could not be derived, the stop offers no archive line for a descriptor of this runner (it may be the session itself) and says so.
- E4: `commandText` (lib/signed-proof-wait.mjs) prints `node` for the process interpreter, so signAndWaitPair and poNow name `node`. `waitAction.executable` stays `process.execPath` as a choice, not a measurement for the wait:
  the repository pins other structured actions as "never a hardcoded node" (a runner spawning without a shell may not resolve a bare `node`: the Codex sandbox EPERM measured for the onboarding actions), and `waitAction` is
  structured data, not printed text; the coordinator may instead set `node` in `proofWaitCommand`. The guard still reads the printed wait (pinned in push-init.test.mjs).
- E5 (measured, already delivered at the base by 76acc9582): finish-feature's commit-required step of the Critic addenda already names `git add -f -- <exactly those paths>` before the commit line, unconditionally (forced staging is always safe).
  A new case pins the greenfield shape: 20 root `evidence/` paths measured ignored by `git check-ignore` under the onboarding seed `/evidence/`, the staging step forces exactly those paths, never the directory. No production change for E5.

## Pins touched

- close-coordinator.test.mjs line of the old stop text: the literal `write-cleanup-receipt --root <repository-root> --lifecycle <id>` is replaced by a stricter assertion (the real root and lifecycle id, and no placeholder left). The `session-cleanup.mjs status` and status-word assertions stay.
- E2 cases live in close-coordinator.test.mjs because no session-cleanup test file exists (the briefed scripts/session-cleanup.test.mjs is not there and no new test file was created).

## Not changed / not proven

- lib/guard/sanctioned-args-scripts.mjs (`sanctionedSessionCleanupArgs`) admits only `--repo <root>` for session-cleanup: the guard will not admit `session-cleanup.mjs ... --root`. It is outside the write scope; the printed stop uses `--repo`. Follow-up.
- lib/pins/three-runner-happy-path-with-two-po-approvals.test.mjs line 406 compares a printed present-plan wait line with `waitAction.executable` (absolute); the printed line now says `node`. Outside the write scope. Follow-up.
- The PO terminal signing blocks built by `renderPoTerminalCommand` (copyCommand) keep their own rendering; only the derived and the wait text name `node`.
- `retireFinishedContinuityOwnerRouteDescriptors` is not called in the stop text (it mutates); the receipt writer still runs it before it lists.
- close-chain-guide.mjs and the CLI help keep their generic `<root>`/`<id>` rows (a verb table, not a stop).
- The full Verify run was not made; only the suites named in the report were run, one at a time.
