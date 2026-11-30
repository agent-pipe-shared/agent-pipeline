# c72b-r2 — refusal texts reach every runner and name one command (candidate 72b, slice R2)

Criterion binding: AC-264 is the closest existing accepted criterion (fresh bounded attempt under its unchanged Spec text). The PRD and the Spec are unchanged.

## Apply order

This patch is a delta on the clone state after `c72b-g2b-shell-reads-outside-the-root-stay-admitted-per-d96`. It does NOT apply to the real checkout until that held patch is applied first; `git apply --check` against the real HEAD exits 1 by design. Against the chain integration clone (g2b applied) it exits 0.

## What

1. `hooks/antigravity-pretool-guard.mjs`: the non-liftable-recovery denial now spreads `consumed.recoveryGuidance` between the cause and the co-denial summary, exactly as `codex-pretool-guard.mjs` does. Claude, Codex and Antigravity print the same `Exact form:` line for the same lifecycle refusal. Test: `hooks/antigravity-pretool-guard.test.mjs` (lifecycle-not-ready case) now expects the line.
2. `lib/guard/read-scope.mjs` (`missingPluginFileShellDenialText`): when the operand under the plugin root contains a glob character, the refusal keeps the code `GUARD-READ-TARGET-MISSING` and stays a refusal, but says globs are not expanded and names the admitted listing form (`rg --files <dir>` or `ls <dir>`, then `| rg <name>`) instead of claiming the file is missing. A plain missing file keeps its text. Test: `RCD33` in `lib/guard/read-command-diagnosis.test.mjs`.
3. `lib/commit-message-policy.mjs`: the `GIT-03-MARKER-MISSING` detail now carries the same one-command form and both Dispatch spellings that `GIT-03-DISPATCH-MISSING` and the guard-git refusal already print (reused constants, no new text). The generated commit-msg hook prints `code: detail`, so it carries the text without a change to `lib/commit-msg-hook-install-core.mjs`. Tests: `CMP050` in `lib/commit-message-policy.test.mjs`, and the unprovenanced-commit case in `scripts/commit-msg-hook-install.test.mjs`.
4. Comments only: the two stale pin-file names (`lib/guard/grammar-denials.mjs`, `lib/pins/powershell-cmdlets-follow-the-posix-lanes.test.mjs`) now name `shell-reads-and-refusals-fit-the-shell.test.mjs`; `lib/guard/powershell-dialect.mjs` no longer calls the Select-String file "contained" (D96 rule, like Get-Content).

Restated case (justified): the Antigravity lifecycle-not-ready case previously asserted the `Re-run the typed project-onboarding-v3 inspection` sentence was ABSENT; once the fixed guidance is transported (as Codex already does, and `codex-pretool-guard.test.mjs` expects those lines) that sentence is present by design. It now expects it, and the `Human override available|sign-intent|...` absence assertion is kept.

## Why

The G1, D1 and G2b slices named these as follow-ups outside their own write scope.

## Not changed

- Globs are not expanded and nothing refused today is admitted; no refusal code changed.
- `lib/commit-msg-hook-install-core.mjs` and `lib/guard/evaluate.mjs` are untouched (the shared text source made it unnecessary).
- The `GIT-03-MARKER-AMBIGUOUS` text is unchanged.
- No new test file; cases were added to existing suites.

## Not proven

- Test-first order: the RED artefact (`evidence/C72B-R2-...-red-evidence.txt`) covers the commit-message-policy case only; the glob-text production edit preceded its RED run, and the Antigravity case was not run RED on its own.
- No full Verify and no Critic review; both stay with the Coordinator.
