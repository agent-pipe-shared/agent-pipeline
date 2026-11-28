# C70 O (G3) — every route that records a verify command runs one shared check, which also sees multi-path, flag-prefixed and package-script forms of `node --test`

Order: a delta on the C70 waves 1 to 5 patch and the ADR-0056 T1 addendum (clone base `54f6888f970583388aaa0e3f87ba918411d874fc`). It does NOT apply to the real HEAD until those are applied first; it applies cleanly on top of them
(`apply --check` on the integration clone: exit 0). Criterion binding: AC-264 is the closest existing accepted criterion; the PRD and the Spec are unchanged.

## Measured first (this machine, Node v24.15.0, fixture with `tests/a.test.mjs` and `other/b.test.mjs`)

| command | exit | `Cannot find module` |
|---|---|---|
| `node --test tests` | 1 | yes |
| `node --test tests/` | 1 | yes |
| `node --test tests other` | 1 | yes |
| `node --test --test-reporter=spec tests` | 1 | yes |
| `node --test tests/a.test.mjs` | 0 | no |
| `node --test "tests/**/*.test.mjs"` | 0 | no |
| `node --test .` | 1 | no (a different failure) |
| `node --test` | 0 | no |

So a directory argument, alone, among several paths or after flags, is red at Verify; a file, a glob and the bare form are green.

## What it does

- New `lib/verify-command-preflight.mjs` exports `verifyCommandConfigurationProblem(command, dir)`: the existing function moved out of `scripts/pipeline-state-c34-13.mjs`. The self-reference refusal and the single-directory refusal text are byte-identical (case VCP-01 pins both texts).
- The original single-path branch (its regex and lstat logic) runs first and unchanged, so every spelling it decided before keeps its verdict, including a trailing backslash and `$DIR/`; the new word-based analysis only adds forms.
- It now also sees: several path arguments (the first directory argument is named, with the same message); `node --test` flags before the paths (`--flag=value` is skipped; a flag written without `=` skips the following word as its value unless it is one of a short list of known boolean flags, so an unknown flag can only make the check pass, never refuse a good command; `--` ends the flags); and `npm test`, `npm run <name>`, `pnpm test`, `pnpm run <name>`, `yarn test`, `yarn run <name>`, resolved through `<project root>/package.json` `scripts`, one level deep, when that script is itself a `node --test ...` form. The refusal names the package.json script, quotes its text and names the working spelling (`node --test "<dir>/**/*.test.mjs"`).
- Everything it cannot decide passes unchanged: pipes, redirects, `;`, `&&`, `$`, backticks, parentheses, backslashes, unknown tools, a missing, unparsable or oversize (>1 MiB) package.json, a missing script, a script that is not `node --test`, a second level of indirection (`npm run` inside a script), extra arguments after `npm test`. It runs no command and writes nothing (case VCP-07 compares a directory snapshot).
- Called from all three routes: set-phase `--verify-command` and first `configure-verify` (both in `pipeline-state-c34-13.mjs`, same call sites as before) and the ADR-0100 replacement route `runConfigureVerifyReplaceRoute` in `lib/verify-replacement.mjs`, right after the flags are validated and before the lifecycle read, the one test run and the signing request. A refused command therefore never runs and never reaches a signature round. The replacement route's PO signature binds the same subject as before; the check adds a refusal in front of it and changes nothing it signs.
- Kernel registration: the new module is imported by kernel paths, so it is added to `lib/guard-maintenance-window-kernel-paths-b.mjs` and named in a new paragraph of the "Protected assets" section of `docs/guard-maintenance-window-threat-model.md`. `lib/verify-replacement.mjs` already is a kernel path (`NEVER_LIFTABLE_KERNEL_PATHS`, candidate 29d); it imports only the new module besides what it already imported.
- `pipeline-state-c34-13.mjs` shrank from 962 to 939 lines.

## Tests

- RED, before the implementation (the module existed only as the original behaviour moved verbatim, so the cases fail on missing behaviour, not on a missing module): `node --test plugins/pipeline-core/lib/verify-command-preflight.test.mjs` in the clone: 15 tests, 4 pass, 11 fail (VCP-02, VCP-03, six VCP-04 forms, VCP-08, VCP-09, VCP-10). Quoted failures: `node --test tests other` returned `null` (`The "string" argument must be of type string. Received null`); `npm test must be refused` (`actual: false`); the replacement route printed only `configure-verify --replace refused (STUB-LIFECYCLE)` where `passes a directory to` was expected.
- GREEN after: the same file, 15 of 15 pass (exit 0). `plugins/pipeline-core/scripts/pipeline-state.test.mjs` 1 of 1 (exit 0; the file is one top-level script), `lib/guard-maintenance-window-kernel-closure.test.mjs` 1 of 1, `lib/pins/configure-verify-names-the-unmet-approval-condition.test.mjs` 9 of 9, `lib/pins/configure-verify-output-lacks-a-walkable-commit-route.test.mjs` 12 of 12 (all exit 0).
- The replacement route has no test file of its own: its cases (VCP-08, VCP-09) are in the new preflight test file and drive the exported `runConfigureVerifyReplaceRoute` with stubbed internals (the preflight refusal is reached before any of them is used; a control command shows the route continues past the check). The first routes get CLI cases in the existing late-verify block of `pipeline-state.test.mjs` (added assertions only; no existing assertion changed): a multi-path form, a flag-prefixed form and an `npm test` indirection are refused and both calibration twins stay byte-identical.
- Journey coverage for AC-264: first configure-verify route covered; set-phase route covered by the shared call (same function, call site unchanged; not separately driven with the new forms); ADR-0100 replacement route covered at the route function, not as a full signed journey.
- Failure class (a verify command that is red on Node 24 because of a directory argument): covered single, multiple, flag-prefixed and package-script forms. Not covered: a script that reaches `node --test` through a shell wrapper, `cross-env`, `npx`, a second level of package scripts, or `&&` chains.

- Step-1 case additions after the first implementation draft (a review of the draft found two gaps, both about the criterion's "never refuse what it cannot decide" and "existing refusal unchanged"): VCP-01 gained `node --test tests\`, `node --test $DIR/` and `node.exe --test tests/` (the first draft lost the trailing-backslash spelling); VCP-06 gained three unknown-flag forms (`--watch-path other`, `--cpu-prof-dir tests`, `--report-dir other`) that must pass. No case was weakened. Final state: preflight file 15 of 15, `pipeline-state.test.mjs` 1 of 1, kernel closure 1 of 1, approval-condition pin 9 of 9, patch check 2 of 2 (all exit 0; run through `test-in.mjs`, not the `capture-evidence.mjs` wrapper, as the briefing's helper route names).
- Scope beyond the briefing's list: `pnpm run <name>` and `yarn run <name>` are also resolved (the briefing named `npm test`, `npm run <name>`, `pnpm test`, `yarn test`); same one-level rule, same refusal.
- The briefing's DoD line says the patch applies to the real HEAD; its chain-slice fact says it does not until C70 waves 1 to 5 and the T1 addendum are applied. The patch follows the fact: `apply --check` exit 0 on the integration clone, expected non-zero on the real checkout.

## Registration the Elephant does

- New lib module `plugins/pipeline-core/lib/verify-command-preflight.mjs`: architecture map owner (same owner as `lib/verify-replacement.mjs`), capability-inventory row if the inventory lists lib modules.
- New test file `plugins/pipeline-core/lib/verify-command-preflight.test.mjs`: a Verify suite entry in `harness/verify-suites.json` (a node:test file) and an inventory row.
- Case-completion row for the new suite `verify-command-preflight.test.mjs`: VCP-01, VCP-02, VCP-03, VCP-04 (six titled forms), VCP-05, VCP-06, VCP-07, VCP-08, VCP-09, VCP-10. The `pipeline-state.test.mjs` suite gains no new case id (assertions inside an existing block).

## Not changed / not proven

- No full Verify run, no Critic pass; the patch was not applied to the real checkout.
- The preflight never refuses a form it cannot decide, so `npm test` over a script that wraps the directory call elsewhere still fails at Verify.
- `node --test .` is refused like any directory (it fails on this Node, with a different message); the working spelling it suggests is `node --test "./**/*.test.mjs"`.
- The decision whether to also run the check inside Verify itself (not only when the command is recorded) is not part of this slice.
