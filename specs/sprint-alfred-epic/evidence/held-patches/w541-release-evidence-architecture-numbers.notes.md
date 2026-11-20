# w541 — the architecture numbers the release may state become one tracked, reproducible output (candidate 33, REL-1)

Slice C33-REL1 of `specs/sprint-alfred-epic/plans/architecture-remediation-plan-2026-11-20.md` (D.6, F.2 item 4). Base: the candidate 33 build clone at `626dad514` (chains L and M in it). Criterion binding: AC-108 is the closest existing accepted criterion; the PRD and the Spec are unchanged.

## What it adds

- `scripts/arch-release-numbers.mjs [<root>] [--json]` (new, tracked, with a purpose and usage header): the eight numbers of the D.6 table as a markdown table (or JSON), each row with the command that produced it and what it was counted from, then the honest-wording lines and the remaining files. Read-only: it writes no file, changes no policy, map, fitness model, hook or guard, and prints no absolute path.
  1. non-test files over the line bound and the lines they hold (every over-line observation of the boundary check, excepted or not);
  2. files past their accepted ratchet (over-line files whose lines exceed the `maxLines` of their boundary-policy exception);
  3. exception count, all and over-line (`readBoundaryPolicy`);
  4. lib and lib/guard imports of scripts/ and hooks/ as edges and importing files, test files, fixtures and test helpers left out (the name rule of case R1; R1 itself counts files directly in `lib/`, this row also counts `lib/guard/` and shows the two parts side by side);
  5. mutually importing folder pairs, without and with test files (survey definitions of A.1 and A.4);
  6. unowned paths and 7. forbidden-dependency findings (findings of the check, accepted exceptions are not counted);
  8. modules in the map and in the fitness model side by side, with the line that no check compares them.
- Honest wording printed under the table: "layering restored" is supported only when the edge count of row 4 is 0; "modular" is always printed as not supported (no module-layer check exists); the Pipeline as an example of the architecture it requires is supported only when row 1 is 0 (D.6's last sentence). Then the over-line files by lines, largest first, at most 20 (a "... N more" line states the cut).
- A row whose number cannot be produced says so: when the boundary check does not measure the tree (no map, invalid map or policy) every row prints `not produced: <reason>` and the claims stay unsupported; row 8 does the same when the fitness model is unreadable. Nothing is printed as 0 in those cases.
- `scripts/arch-release-numbers.test.mjs` (new, 5 cases on real Git fixtures): eight rows with the measured values, markdown form and no write, unproduced numbers, the wording rule at both edge counts, sorting and the cap of 20.
- `docs/operating-tools.md`: one row for the script.

Reuse: `scripts/arch-measure-summary.mjs` runs at module top level and prints text only, so it cannot be imported and does not print the D.6 numbers; it is unchanged (a new script, as the briefing allowed when reuse cannot produce a number). The script imports the check and `extractJsImports` from the plugin beside it, so one checkout gives one set of definitions.

## Registration

`node harness/scripts/check-verify-suite-registration.mjs --root <clone>` after committing the new files: `1237 registered, 0 declared exclusion(s), 0 unregistered`. It walks only `harness/` and `plugins/pipeline-core/`, so it asks for nothing and `harness/verify-suites.json` and `docs/product-capability-inventory.json` are NOT touched. Like `arch-measure-summary.test.mjs` and `arch-measure-size.test.mjs`, the new suite is therefore not run by Verify; adding it is a one-entry registration in the PO-signed protected path (TP-13) if wanted.

## Measured record at the clone base (command: `node scripts/arch-release-numbers.mjs <root>` on the clone)

Verbatim output, taken at the patch head (the patch adds only the script, its test and one docs row, none of which changes rows 1 to 8):

```
| # | Number | Value | Produced by | Counted as |
|---|---|---|---|---|
| 1 | non-test files over the line bound / lines held by them | 57 files / 123694 lines (bound 1000) | `node scripts/arch-release-numbers.mjs <root>` | node plugins/pipeline-core/scripts/architecture-boundary-check.mjs --root <root> --json: every over-line-bound observation, excepted or not (_observed) |
| 2 | files past their accepted ratchet | 27 files | `node scripts/arch-release-numbers.mjs <root>` | node plugins/pipeline-core/scripts/architecture-boundary-check.mjs --root <root> --json: over-line files whose lines exceed the maxLines of their boundary-policy exception |
| 3 | exception count (all / over-line) | 55 / 41 | `node scripts/arch-release-numbers.mjs <root>` | architecture/boundary-policy.json exceptions (readBoundaryPolicy) |
| 4 | lib and lib/guard imports of scripts/ and hooks/ (edges / importing files) | 17 edges from 14 files (lib 5 / 5, lib/guard 12 / 9) | `node scripts/arch-release-numbers.mjs <root>` | non-test files directly in plugins/pipeline-core/lib and plugins/pipeline-core/lib/guard (case R1 of plugins/pipeline-core/scripts/architecture-boundary-check.test.mjs counts files the same way, for plugins/pipeline-core/lib only); fixture and test-helper names are left out |
| 5 | mutually importing folder pairs (without / with test files) | 6 (16 with test files) | `node scripts/arch-release-numbers.mjs <root>` | plan A.4 (folder pairs that import each other): the directory of each source file, edges as defined in the header of this script (A.1); a pair counts once when each folder has a file edge to the other |
| 6 | unowned paths | 0 | `node scripts/arch-release-numbers.mjs <root>` | node plugins/pipeline-core/scripts/architecture-boundary-check.mjs --root <root> --json: violations with rule unowned-path (findings, accepted exceptions are not counted) |
| 7 | forbidden-dependency findings | 0 | `node scripts/arch-release-numbers.mjs <root>` | node plugins/pipeline-core/scripts/architecture-boundary-check.mjs --root <root> --json: violations with rule forbidden-dependency (findings) |
| 8 | modules in the map / in the fitness model | 6 / 5 | `node scripts/arch-release-numbers.mjs <root>` | node plugins/pipeline-core/scripts/architecture-boundary-check.mjs --root <root> --json: counts.modules; architecture/fitness-model.json: modules list length (no check compares them (remediation plan D.6, stated there and not re-verified by this script)) |

Wording the release notes may use:
- layering restored: not supported (17 such imports remain)
- modular: not supported (no module-layer check exists)
- the Pipeline as an example of the architecture it requires: not supported (57 non-test files are over the line bound)

What remains by file and size (non-test files over the bound, largest first, at most 20):
- 15346 plugins/pipeline-core/scripts/pipeline-state.mjs
- 10120 plugins/pipeline-core/lib/onboarding-continuity.mjs
- 7336 plugins/pipeline-core/lib/project-onboarding-v3.mjs
- 7057 plugins/pipeline-core/lib/human-guard-override.mjs
- 3166 plugins/pipeline-core/lib/session-cleanup-recovery.mjs
- 3077 plugins/pipeline-core/scripts/po-human-approval.mjs
- 3020 plugins/pipeline-core/hooks/guard-push.mjs
- 2739 plugins/pipeline-core/scripts/pipeline-start-preflight.mjs
- 2577 plugins/pipeline-core/scripts/codex-critic-isolation.mjs
- 2526 plugins/pipeline-core/lib/native-goldfish-host-state.mjs
- 2325 plugins/pipeline-core/lib/guard-maintenance-window.mjs
- 2166 plugins/pipeline-core/scripts/codex-critic-host.mjs
- 1992 plugins/pipeline-core/hooks/guard-dispatch-budget.mjs
- 1975 plugins/pipeline-core/scripts/onboarding-init.mjs
- 1921 setup.mjs
- 1891 plugins/pipeline-core/lib/governance-event-store.mjs
- 1890 plugins/pipeline-core/lib/guard/shell-grammar.mjs
- 1793 plugins/pipeline-core/lib/backlog-state.mjs
- 1793 plugins/pipeline-core/lib/session-authority-registry.mjs
- 1751 plugins/pipeline-core/scripts/dispatch-briefing.mjs
- ... 37 more
```

Cross-checks made: the boundary check's own count of findings is 43 over-line findings, 0 unowned, 0 forbidden (`node scripts/arch-measure-summary.mjs <clone>`, also with the new files in the tree); row 1 is 57 = the 56 files `arch-measure-size.mjs` counts in its three folders plus `setup.mjs`; row 4's `lib` part is 5 files, the same count as the 5 names of `LIB_INVERSION_OFFENDERS` in case R1 (compared by count, not by name).

## Not changed / not proven

- No policy, map, fitness model, hook, guard, schema, status or policy key; `harness/verify-suites.json` and the capability inventory are untouched.
- Row 5 follows plan A.4 ("Folder pairs that import each other", which lists the folders as directories such as `lib`, `lib/guard`, `scripts`, with file edges each way, non-test, and a count with test-source edges): folder = the directory of the file, an edge counts between two source files (an import of a non-source file is not an edge). The plan's 9 and 15 were taken on another tree and are not reproduced here; the 6 and 16 above are the same definition on this clone.
- Row 4 is specific to this repository's `plugins/pipeline-core/{lib,lib/guard}` and `{scripts,hooks}` layout; on another tree it reads 0 edges. Row 8's "no check compares them" is the statement of D.6 (F.2 item 2), not something the script proves.
- Rows 2, 4 and 5 are computed by this script from the check's own file set and imports, not read from a field of the check; `node plugins/pipeline-core/scripts/architecture-boundary-check.mjs --root <root> --json` cannot reproduce them directly.
- No rule fails when a number grows: the script only reports. The plan's D.6 names the rules that do (the boundary check, R1, GS-16 gate changes).
- The full Verify run was not made; the Critic batch and PO acceptance are pending.
