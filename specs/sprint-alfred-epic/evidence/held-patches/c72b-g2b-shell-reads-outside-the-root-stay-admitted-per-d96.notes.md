# c72b-g2b — a shell read of an ordinary file outside the project stays admitted (PO decision D96); only credentials are refused (candidate 72b, slice G2b)

Closest existing accepted criterion: AC-264 (fresh bounded attempt, its Spec text unchanged). The PRD and the Spec are unchanged.

Apply order: this patch is a delta on the held patch `c72b-g2-reads-stay-in-the-root-and-shell-refusals-are-short-and-per-shell`, which MUST be applied first. It was saved and checked against `scratch/agent-out/c72b-int` (`apply --check` exit 0 there; exit 1 on the unchained real HEAD is expected). The check file asserts only that the patch exists, is non-empty and touches the briefed files; it runs no `git apply`.

## What it changes

- Reverses the containment part of G2, which contradicted the standing PO decision D96 (reading outside the repository is generally allowed except credentials, runner-neutral; writes unchanged).
- `lib/guard/shell-grammar-core-1.mjs`: `isReadOperandInsideBoundaries` and its private helper `isInsideReadBoundary` are deleted (nothing else used them), together with the two imports they alone needed (`relative`, `pathInside`). `isApprovedSingleCommandReadArg`, `isSafeExactPassiveFile`, `isSafeRecursiveGrepOperand` and the bounded cat pipeline operand check go back to the passive-read policy alone. The executable-input lane stays contained as before.
- `lib/guard/shell-grammar.mjs`: `sed -n Np`, `find` start paths and the names-only `ls` operand lose the containment requirement and the import.
- Tests: the pin was renamed (its title promised containment) from `lib/pins/reads-stay-in-the-root-and-refusals-fit-the-shell.test.mjs` to `lib/pins/shell-reads-and-refusals-fit-the-shell.test.mjs`. Every "outside file refused" case became "outside ordinary file admitted, outside credential file refused" (credential fixture `keys/id_rsa` in a sibling directory), on the helper-level lists and on all three runners (Claude, Codex, Antigravity). 120 cases (was 109 in G2's notes; the credential cases are additions). Two relocated cases: `ls -la ../neighbour` names-only is now admitted (moved to the admitted list; a refused `-R ../neighbour` replaces it), and `Select-String -Path ../neighbour/index.html -Pattern x` is admitted by the PowerShell tool like `Get-Content` of the same path (moved to the admitted list; a credential path takes its place in the refused list).
- G23PM05 (`g23-cross-runner-passive-matrix.test.mjs`) and RCD22 (`read-command-diagnosis.test.mjs`) are restated to their base form (G2 changed them only for containment).
- Kept from G2: names-only `ls` long clusters, PowerShell `Get-ChildItem -Force` and one-file `Select-String`, the once-per-scope PowerShell grammar table, no rg hint for PowerShell.

## RED first

The edited pin was run against the G2 code before any production edit: every new "admitted" case failed on the missing behaviour (outside ordinary file refused). Evidence: `evidence/C72B-G2B-SHELL-READS-OUTSIDE-THE-ROOT-STAY-ADMITTED-PER-D96-red-evidence.txt`.

## D96 cases in `hooks/guard-lifecycle-ready.test.mjs`

Proved with rg, not run (briefed not to): the file is not touched by G2 or G2b, its only `GUARD-READ-SCOPE-OUTSIDE-ROOT` expectations (944, 13770, 13911) are base-form cases, and G2b restores the base behaviour of the shell lanes, so the D96 cases (~7706-8081) need no restating. The list of "will need restating" cases in the G2 notes is void once G2b is applied.

## Targeted results in the clone (one suite at a time)

pin 120 / 120; `passive-read-policy.test.mjs` 19 / 19; `g23-cross-runner-passive-matrix.test.mjs` 7 / 7; `read-option-operands.test.mjs` 20 / 20; `read-command-diagnosis.test.mjs` 36 / 36; `powershell-cmdlets-follow-the-posix-lanes.test.mjs` 336 / 336.

## Deliberately not changed / not proven

- Comments outside the write scope still name the old pin file name: `lib/guard/grammar-denials.mjs` line 30 and `lib/pins/powershell-cmdlets-follow-the-posix-lanes.test.mjs` line 273. A comment `lib/guard/powershell-dialect.mjs` (about 242) says `Select-String` takes a "contained" file; it now follows the same D96 rule as `Get-Content`. Follow-up, comments only.
- The new pin file needs registration in `harness/verify-suites.json` (TP-13) under its new name; the G2 registration (old name) must be replaced.
- The `rg` lanes were never contained (G2 notes follow-up) and stay as they are, now consistent with the shell lanes.
- No Windows or macOS run; `hooks/guard-lifecycle-ready.test.mjs` not run.
