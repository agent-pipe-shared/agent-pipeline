# c77-w3-g23-help — Register critic-round-cli.mjs in SCRIPTS_ANSWERING_HELP (G23C003)

Slice `c77-w3-g23-help` (AC-264), developed in `scratch/clones/c77-w3-g23` on top of all 12 C77 Wave 1–3 held patches (base commit `54adf06b9313b62be6e0f4d6f9ae942cae56abaa` over candidate `e96c2e0058295a379e5629d5dceea952344940e8`, clone HEAD `7451a8c9d6a6ee3f938489c628cb21132a60113b`).

## What it changes

- `plugins/pipeline-core/lib/guard/command-catalogue.mjs` (line 134): added `"critic-round-cli"` to the `BOTH_HELP_FLAGS` (`["--help", "-h"]`) list in `SCRIPTS_ANSWERING_HELP` on the existing line, keeping `command-catalogue.mjs` at `1000` lines (`<= 1000`).
- Verified in `plugins/pipeline-core/scripts/critic-round-cli.mjs` (lines 400–403, 453–458) that both `--help` and `-h` print `CRITIC_ROUND_HELP` and exit `0` without writing files.

## Tests & Verification (clone HEAD `7451a8c9d6a6ee3f938489c628cb21132a60113b`)

- RED baseline (`evidence/c77-w3-g23-help-red-evidence.txt`): `node scripts/clone-slice/run-in.mjs scratch/clones/c77-w3-g23 --test --test-timeout=120000 plugins/pipeline-core/lib/guard/g23-read-help.test.mjs` — `14 pass, 1 fail` (exit `1`), failing `G23C003` with `actual: [ 'critic-round-cli.mjs' ]`.
- `node scripts/clone-slice/test-in.mjs scratch/clones/c77-w3-g23 --test-timeout=120000 plugins/pipeline-core/lib/guard/g23-read-help.test.mjs`: `15 pass, 0 fail, 0 skipped` (`exit 0`).
- `node scripts/clone-slice/run-in.mjs scratch/clones/c77-w3-g23 plugins/pipeline-core/lib/guard-maintenance-window-kernel-closure.test.mjs`: `11 passed, 0 failed` (`exit 0`, plus `node scripts/clone-slice/test-in.mjs scratch/clones/c77-w3-g23 --test-timeout=120000 plugins/pipeline-core/lib/guard-maintenance-window-kernel-closure.test.mjs`: `1 pass, 0 fail`).
- `node plugins/pipeline-core/scripts/architecture-boundary-check.mjs --root scratch/clones/c77-w3-g23`: `pass (2734 source files, 0 violations, 0 accepted)` (exit `0`).

## Deliberately not changed

- Did not wrap line 134 onto a new line (kept `command-catalogue.mjs` at `1000` lines instead of violating the 1000-line bound).
- Did not raise `architecture-contract-bypass-ratchet` or edit any protected `TP-*` test file or tracked worktree file outside the three `c77-w3-g23-help.*` deliverables.
