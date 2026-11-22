fix(guard-push,clone-slice): fix promotion envelope sourceCommit lookup and hermetic Verify env

- Restore `validation.sourceCommit === data?.commit` in `guard-push-part-3.mjs` where C34's context parameter rewrite introduced `validation.pCtx.srcCommit` (`TypeError` in `guard-push-promotion-tests`).
- Rename `origin` to `upstream` in `scripts/clone-slice/mk-fv-clone.mjs` instead of adding a second remote on detached HEAD (`remote-ambiguous` in `security-scan`).
- Set `GIT_EDITOR: "true"` on the two real `git -c core.editor=true rebase --continue` spawns in `guard-lifecycle-ready.test.mjs` so `verify-journal.mjs`'s ambient `GIT_EDITOR=false` does not override `core.editor`.
- Pass `env: {}` in `pipeline-start-preflight.test.mjs` (`trusted Windows custody leaves bootstrap ready`) to isolate the hermetic fixture from host runner markers.

AI-Assisted: true
Dispatch: stage-0 (elephant)
