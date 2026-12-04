# c75 AN — onboarding inspect names an empty legacy State leftover with its one repair (candidate 75, PO tile 2026-12-03, follow-up of AA)

Criterion binding: AC-264 is the closest existing accepted criterion (fresh bounded attempt under its unchanged Spec text); the PRD and the Spec are unchanged.
Base: the applied C75 chain at `d37859b2cfd0dad32839318503920804eb028bdf` (clone `scratch/agent-out/c75-an`). The chain is NOT in the real HEAD; the patch applies to the chain clone `scratch/clones/c75b` (`apply --check` exit 0), and the check test applies it there, the repository root only where that clone is absent.

## What changed

AA made an empty or whitespace-only `.claude/pipeline-state.json` beside neutral authority harmless (`readProjectAuthority` marks `legacyStateLeftover`), but the ready gate admitted only two warning codes, so inspect could not show it (an unknown code on a ready result is `PORG-INVALID-OBSERVATION`). Now it can, as a third admitted ready warning; the result stays `ready`.

| File | Change |
|---|---|
| `lib/project-onboarding-v3-c34-3.mjs` | Third code `legacy_state_empty_leftover` in `READY_RESULT_WARNING_CODES`; new `legacyStateEmptyLeftoverWarning(authorityRead)` builds the closed entry (`path` = the legacy path, `code`, one-line `message` that carries the repair, `guidance`, `severity: "warning"`, `repairCommand` = `LEGACY_STATE_BLANK_REPAIR_COMMAND`) only when the read carries `legacyStateLeftover`; `pushReadyWarning` is now exported. |
| `lib/project-onboarding-v3-c34-6.mjs` | `readyLifecycleResult` reads the project authority once (a failed read adds nothing) and pushes the warning through `pushReadyWarning` onto the ready result's diagnostics. |
| `lib/project-onboarding-v3.mjs` | Re-exports `legacyStateEmptyLeftoverWarning`. |
| `lib/project-onboarding-ready-gate.mjs` | New validator `validLegacyStateEmptyLeftoverWarning`: exact keys, every value equal to the producer's closed output (so another path, command, message or severity fails), AND `isBlankLegacyState(root)` (the file must really be blank under the root). At most one such entry per result. Registered as the third entry of `READY_WARNING_VALIDATORS`, so `READY_GATE_WARNING_CODES` grows with it. |
| `lib/project-onboarding-ready-gate.test.mjs` | Two new cases (below); the existing producer-vs-gate pin recognizes the new code by its builder literal (the old literal match is session-cleanup specific); no existing case weakened. |

`project-onboarding-v3.mjs inspect` prints the result JSON as before; the advisory is the warning entry in `diagnostics`, one line: `Advisory: .claude/pipeline-state.json is an empty leftover (harmless). Remove it with exactly: rm .claude/pipeline-state.json`. No script change was needed.

New cases (each named for the case-completion row; the gate test is a plain node:test file with no completion row of its own):

- `C75 AN the producer names an empty legacy State leftover with its one repair, and only then` (leftover gives the warning with the exact repair; no leftover and the migration-required read give none; the code is in both closed sets).
- `C75 AN a ready observation carrying the exact legacy-leftover warning stays ready; a forged one is PORG-INVALID-OBSERVATION` (ready alone and beside another admitted warning; another path, another command, another message, an error severity, an extra key and a doubled entry are refused; a non-empty or absent legacy file refuses even the exact entry).

RED: both failed against the original code (missing builder, TypeError); GREEN: gate test 38/38 pass. A non-empty legacy file keeps the migration route through the unchanged AA authority read (`migration-required`, no `legacyStateLeftover`, so no warning).

## Not changed

- The guard's own advisory (`lib/guard/lifecycle-gate.mjs`) and `project-authority-read.mjs`: unchanged.
- No docs or skill reference enumerates the ready-gate warning codes (searched); `harness/verify-suites.json` only mentions `cleanup_residue_foreign` in a case description.

## Not proven

- No end-to-end run of `project-onboarding-v3.mjs inspect` over a real fixture with a blank legacy State: the producer wiring in `readyLifecycleResult` is covered by the builder and gate cases, not by a full inspect fixture. `project-authority.test.mjs` (the AA read cases) was run unchanged.
- A Windows run was not made.
- The coordinator refreshes the product capability inventory after integration.
