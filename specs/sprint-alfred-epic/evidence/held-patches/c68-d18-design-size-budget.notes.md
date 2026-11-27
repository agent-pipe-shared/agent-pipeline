# c68-d18 — a design size budget that scales with the feature's complexity, printed before writing and shown at present-plan, never a refusal (candidate 68)

Applies after c68-s7 + c68-s1 + c68-d1..d6 + c68-d8..d16 + the integration commits (delta on that state; it does not apply to the repository before them, `apply --check` exit 0 on the integration clone). Criterion binding: AC-191 is the closest existing accepted criterion; the PRD and the Spec are unchanged. PO tile 2026-11-27 (T2) binds the constraint: the budget scales with complexity and is never a fixed cap.

## What it changes

Measured cause: in a recorded greenfield run one runner spent 25.9 minutes of pure model time on the PRD, Spec and ADRs of a small feature, against 10.6 minutes on another; the guidance said "favor thorough, comprehensive coverage ... over brevity" and no size check existed.

| Item | File | State |
|---|---|---|
| (1) library | `lib/design-size-budget.mjs` (+ `lib/design-size-budget.test.mjs`, 13 cases) | done |
| (2) read-only CLI, one JSON line `pipeline.design-size-budget.v1`, exit 0 advisory / 2 usage | `scripts/design-size-budget.mjs` | done |
| (3) advisory line at `present-plan` (epic and feature) | `scripts/pipeline-state-c34-13.mjs` (+4 net lines, 958 to 962) | done; needs two registrations outside this scope, see below |
| (4) guidance | `skills/pipeline-start/references/kickoff-design.md` | done |

- Formula: `base(profile) + perModule x modules + perCriterion x criteria` per document kind; one exported frozen table `DESIGN_SIZE_BUDGET_TABLE` holds every constant (PRD 1200/2500 base, 120 per module, 40 per criterion; Spec 2000/4000, 150, 120; ADR 600 flat for each ADR). The header marks the constants provisional, to be recalibrated against recorded runs. Small case (feature, 2 modules, 5 criteria): PRD 1640, Spec 2900. Large case (epic, 40 modules, 150 criteria): PRD 13300, Spec 28000.
- Inputs, nothing new stored: modules from the PRD architecture block through `readPrdModules` (no block, or an invalid one, counts as 0 modules); criteria from the Spec through the host criterion parser `scanAcceptedCriterionRows` (distinct ids of valid normative rows, the same rows the hand-off sees); profile from the submitted plan. Words are tokens holding a letter or digit, without fenced code blocks and without everything from a `<!-- DE-REFERENCE-BELOW` marker line on.
- `present-plan` line, printed for epic and feature right after the plan presentation is recorded: `Design size: PRD <w> of <budget> words, Spec <w> of <budget> words (budget from profile <p>, <m> modules, <c> criteria)`, with `; over the complexity budget: say why in the presentation to the PO, or shorten` appended when a document is over. A document that cannot be read prints `Design size: not measured (<reason>)`. The measurement never throws, never changes the exit code, never refuses, and writes no state field.
- Guidance: the "favor ... over brevity" sentence is replaced by short sentences (cover every material input completely; depth follows complexity and the budget command is run once module and criterion counts are known; a large domain such as a banking CRM gets a comprehensive PRD and Spec per phase, a small feature a short one; going over is allowed when the reason is told to the PO). The follow-up-question rule against a thin PRD is kept.

## Test-first

RED (clone, before any production edit): `node scratch/agent-out/test-in.mjs scratch/agent-out/c68-d18 plugins/pipeline-core/lib/design-size-budget.test.mjs` printed `ℹ tests 1 / pass 0 / fail 1`, exit 1 (the module did not exist). GREEN after implementation: 13 of 13. Three cases were corrected after the first GREEN run, all test defects and none a weakening of the criterion: two hand-computed expectations were arithmetic slips (a 10-word line counted as 9; a PRD budget 1200+360+280 written as 1680 instead of 1840, while the neighbouring assertion on the same budget already held) and the architecture-block fixture still held the skeleton's `REPLACE:` placeholders, which the real parser rightly rejects.

## Checks (clone, one suite at a time)

- `lib/design-size-budget.test.mjs`: 13 of 13 pass (small case, large case with strict monotonicity, frozen table and provisional header, the word-count exclusions, 3 modules and 7 criteria read from real documents, no architecture block = 0 modules, over/within and the sentence, unreadable/absolute/escaping paths, CLI budget mode, CLI measure mode, CLI usage errors exit 2, guidance pin, wiring pin).
- `scripts/pipeline-state-inspect.test.mjs`: 32 of 32. `lib/pins/greenfield-design-course-cost-and-proportionality.test.mjs`: 6 pass, 1 skipped (the skip pre-exists), 0 fail. Other readers of `kickoff-design.md`: `lib/pins/acceptance-criteria-are-examined-as-whole-user-journeys.test.mjs` 13 of 13, `skills/pipeline-start/pipeline-start-v3.test.mjs` 9 of 9.
- End to end, observed: `scripts/design-approval-route.e2e.test.mjs` (real `present-plan` runs through the library change): 24 of 24. A temporary probe in that file (reverted, the file is not in the patch) showed the real output line `Design size: PRD 11 of 1240 words, Spec 11 of 2120 words (budget from profile feature, 0 modules, 1 criteria)`.
- Patch check: `node --test --test-timeout=600000 specs/sprint-alfred-epic/evidence/held-patches/c68-d18-design-size-budget.check.test.mjs`.

## Partial: three registrations outside the write scope (the Coordinator lands them with the patch)

`scripts/pipeline-state-c34-13.mjs` is a guard-kernel file and a library file it imports is a kernel path, and the architecture check counts a script importing a library file that is not a public contract. Without these three one-line changes two suites stay red; each was applied in the clone, shown green, and reverted so that the patch keeps to its six files:

1. `lib/guard-maintenance-window-kernel-paths-b.mjs`: append `"plugins/pipeline-core/lib/design-size-budget.mjs", // pipeline-state-c34-13.mjs (C68 D18)` before the closing `]);` (after the `architecture-contract-bypass-ratchet.mjs` line). Without it `guard-maintenance-window-kernel-closure.test.mjs` GMWKC01 fails with 1 violation (the library's own imports, `critic-accepted-contract.mjs` and `module-dispatch-scope.mjs`, are already kernel paths).
2. `docs/guard-maintenance-window-threat-model.md`, Protected-assets prose (around line 383): name `lib/design-size-budget.mjs` (`scripts/pipeline-state-c34-13.mjs`) once, as the list there does for each path; GMWKC03 fails without it. With 1 and 2 applied the closure suite passed in the clone.
3. `architecture/map/pipeline-core-lib.md`: add `plugins/pipeline-core/lib/design-size-budget.mjs` to `publicContracts`. Without it the boundary check reports `contract-bypass-growth` (module `pipeline-core-scripts`, 1447 to 1449 imports: the present-plan import and the CLI import). With it the clone's own `architecture-boundary-check.mjs --root <clone>` printed `pass (2623 source files, 0 violations)` and the bypass count fell to 3426, so the recorded ratchet needs no raise.

Owner for the architecture map and capability inventory: the two new library files belong to `pipeline-core-lib` (`lib/design-size-budget.mjs`, its test), the new CLI to `pipeline-core-scripts` (`scripts/design-size-budget.mjs`); the capability-inventory entry is the Coordinator's after landing.

- Present-plan end-to-end case: the Verify-registered present-plan suites (`scripts/pipeline-state.test.mjs`, `scripts/design-approval-route.e2e.test.mjs`) are outside the write scope, and `pipeline-state-inspect.test.mjs` only asserts the next action, so it has no present-plan case to extend (it is unchanged). The wiring is pinned in `lib/design-size-budget.test.mjs` (DSB-13) and the printed line was observed once as above. The exact missing case: in `scripts/design-approval-route.e2e.test.mjs` `runRoute`, after `out.present.status !== 0` (about line 739), assert that `out.present.stdout` matches `/^Design size: PRD \d+ of \d+ words, Spec \d+ of \d+ words \(budget from profile feature, \d+ modules, \d+ criteria\)/mu`.
- `lib/design-size-budget.test.mjs` is a new test file: it needs registration in the Verify suite list.

## Not changed / not proven

- No refusal, gate, exit-code change or state field was added anywhere; no fixed size for all features exists (every budget is derived from profile, modules and criteria). The ADR budget is measured only when ADR paths are passed (CLI `--adr`); `present-plan` passes none, so it shows only PRD and Spec.
- The constants are provisional and uncalibrated: the starting values come from the briefing, not from a fit to recorded runs. In the e2e fixture the module count was 0 (that fixture's PRD carries no architecture block the reader accepts); the line is correct for such a PRD but that fixture does not exercise the module term.
- Word counting leaves out fenced blocks and the German reference tail only; an HTML comment or a table's text is counted as words. A Spec whose criteria sit outside a normative "Acceptance criteria" heading counts 0 criteria (the host parser's rule), which lowers its budget.
- The full Verify run was not made; integrated review and PO acceptance are pending with the Coordinator.
