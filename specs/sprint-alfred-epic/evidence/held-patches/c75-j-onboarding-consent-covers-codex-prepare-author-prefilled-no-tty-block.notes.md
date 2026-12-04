# c75 J — consent covers dispatch prepare and the host-commit wait, author question prefilled, model-role bootstrap never waits on stdin, an empty repository is a deferred state

Applies on top of the C75 build clone tip (GW-17 wording in `onboarding-consent-scope.mjs`); `git apply --check` against the real HEAD exits 0.
The criterion binding is AC-264, the closest existing accepted criterion; the PRD and the Spec are unchanged.

## What it adds

- T-C9: `lib/onboarding-consent-scope.mjs` gets one covered step `dispatch-prepare` (appended last, so the earlier ids keep their order): `prepare-dispatch.mjs goldfish` and `wait-host-commit.mjs`. The Critic round's prepare/close, the design approval, push, release and every override stay outside (pinned). The escalation justification line already names the consent record and the step text; it is unchanged (three existing G20-45 cases pin its exact text).
  `references/onboarding-recovery.md`: one sentence tells the agent to quote the `escalationJustification` and names the EROFS repair.
- GW-4: the `SDC-AUTHORITY-UNAVAILABLE registry-lock-create-failed: ...` message (rendered in `lib/session-authority-registry-part-1.mjs`) now also says: in a sandboxed Codex run rerun the same command escalated, which the onboarding consent covers. Its existing test matches only the prefix.
- R-14: `lib/project-onboarding-v3-author-identity.mjs` gets `proposedGitAuthor(root, fs)` (`git config --local --get`, then `--global`; single plain line, at most 320 bytes) and `withAuthorPrefill(action, root, fs)`. The author question (a `collect-input` asking `gitAuthorName`) gets `reviewedDefaults.gitAuthorName/gitAuthorEmail` with `source` and `requiresConfirmation: true` plus a guidance sentence; the fields are still asked and nothing is written. Callers wrapped: `project-onboarding-v3-c34-5.mjs` (intake consent), `-c34-6.mjs` (two sites), `-c34-7.mjs`. Test: `lib/held-git-author.test.mjs` (new case `R-14`).
- R-5: `scripts/model-role-bootstrap.mjs`: TTY detection by `isatty(0)/isatty(1)` (the stdin stream is no longer touched in a non-TTY run) and the new `createModelRoleBootstrapQuestion`, which builds no prompt without a TTY and answers empty (the digest check then fails typed, as before).
- R-21: with no commit yet the non-family bootstrap answer is `status: "deferred"`, `deferred: true`, and the notice says it runs once the first commit exists, a deferred state, not a failure (exit 0 unchanged; the family-active stop is unchanged). A thrown error is mapped by the new `modelRoleBootstrapFailureFromError`: EROFS gives `cause: "EROFS"` and a notice naming the escalated rerun.
- Case ids: no new case id in `model-role-bootstrap.test.mjs` (assertions added to MRB24 and the unborn-HEAD case; count stays 26). `onboarding-consent-scope.test.mjs` is a plain node:test file: one new case `C75-T-C9` (4 cases), plus new facts and the new scope id. `held-git-author.test.mjs`: one new case (6 cases). Neither file has a case-completion row known to me; none was added.

## Checks (clone, one suite at a time)

- RED first: `onboarding-consent-scope.test.mjs` 3 of 4 failed on the missing behaviour (missing fact "prepare a Goldfish dispatch", scope ids without `dispatch-prepare`, no covering step); `held-git-author.test.mjs` failed on the missing export `proposedGitAuthor`. The model-role cases were not run RED separately (same shape: missing exports).
- GREEN: consent-scope 4/4, `model-role-bootstrap.test.mjs` 26/26, `model-role-bootstrap.readonly.test.mjs` 13/13, `held-git-author.test.mjs` 6/6, `onboarding-consent-mark.test.mjs` 27/27. The check file of this patch: see the report.

## Deviations and not changed

- Length caps kept (en 1300, de 1500): to fit the new bullet, other step wording was shortened without dropping a required fact (en 1296, de 1494 measured; hooks "refresh" without "activate", seal without "plan", some bullets as noun phrases, "Your yes lets ..."). Final wording (en "intake and kickoff", de keeps "Artefakte"; "seal plan" restored because three G20-45 cases pin it) re-run green on clone HEAD b9cd801a7: consent-scope 4/4 (now also asserts the GW-4 message text by reading the registry source), consent-mark 27/27, session-authority-lock-wait 11/11. NOT completed: `project-onboarding-v3.test.mjs` (11431 lines) was started twice in the foreground and the harness moved it to the background both times; no result was read. Run it alone before landing (callers c34-5/6/7 changed). The bootstrap suites (26/26, 13/13) and held-git-author (6/6) were last run before the final wording trim, which does not touch their files.
- T-C9 wiring gap: `codex-native-dispatch-prepare.mjs` (line ~178) prints `hostCommitWaitCommand` as a plain string and its output does not pass `coverOnboardingOutput`, so no `escalationJustification` is printed for the prepare call or the wait yet; the consent now covers them in the question and the record, but the output edge needs a change in that file (not in this scope).
- GW-4 has no assertion of its own (its test file is outside the scope); `session-authority-lock-wait.test.mjs` line 170 matches the prefix only.
- Author guidance in `collectAuthorIdentityAction` still says "never a value the PO did not type" next to the prefill sentence; not reworded.
- R-21 order: the bootstrap is invoked at session start by the start skill/preflight (`pipeline-start-preflight.mjs`, `references/model-role-*.md`), not by the onboarding commits; in an empty repository it precedes the first commit, hence the deferred state.
- `prepare-dispatch.mjs critic-round ...` is deliberately not covered.
- R-5 root cause not reproduced in a real Antigravity run: the previous code only read stdin when a question was asked, so the measured block may come from the host holding stdin; the change removes every stdin access without a TTY. Not proven live.
- R-21 order: the bootstrap is not moved after the onboarding's first commit (the scripts that make it are not mine); it now reports itself deferred. Whether the onboarding calls it before the first commit was not measured.
- `project-onboarding-v3-c34-5.mjs:548` (static author action without `fs`) is left without prefill.
- `GUARD-ORCHESTRATOR-BUSY-POLL` (R-21 mention) is a guard file, not touched.
