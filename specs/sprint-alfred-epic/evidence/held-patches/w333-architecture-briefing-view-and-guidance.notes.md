# w333: the briefing shows each allowed dependency as an interface view; the happy path names the project's line bound (candidate 33, slice C33-AFD, changes 8 and 10 of the bounds verification)

## What

- `plugins/pipeline-core/scripts/dispatch-briefing.mjs`: `architectureContextLines()` now adds, after the module lines and before the "no single module owns" line, one line per distinct allowed dependency of the touched modules: `- Architecture, interface of <dep> (allowed dependency of <module>[, <module>]): <responsibility> Public contracts <first 3> and N more.` The view is computed at dispatch time from the module objects the map bundle already holds (new helper `dependencyInterfaceViews`); nothing is stored and no file is added. Fixed bounds: at most 8 dependencies (a ninth and later one becomes one summary line), a responsibility of at most 240 characters (whitespace folded, cut with `...`), the first 3 public contracts, one line per dependency. A dependency the map does not hold gets a line saying so ("the map has no module with this id."); it is never a refusal. That branch is only defensive: `loadMapBundle` (`module-inventory.mjs`) already refuses an unknown `allowedDependency`, so a loaded map never reaches it. The line deliberately does not say which tool names the problem (an earlier wording did, unverified; the string and its case were corrected within this dispatch). A module without allowed dependencies adds no line, so its briefing is byte-identical to before.
- `plugins/pipeline-core/skills/pipeline-start/references/happy-path.md`: the one place that stated a bare 1000 as the rule now says "line bound: the project's line bound (default 1000) in lines per hand-written source file". Nothing else changed in guidance.
- `plugins/pipeline-core/scripts/dispatch-briefing.test.mjs`: four new cases (see Tests).

## Why

Section F, changes 8 and 10 (neutral part) of `specs/sprint-alfred-epic/plans/architecture-bounds-verification-2026-11-19.md`. The briefing named an allowed dependency only by id, so an agent had to open the dependency's concept file to learn what it may import. The happy path told every project a 1000-line rule although the bound is the project's own (`lineBound`, default 1000).

## Tests (test first)

Written before the production edit and RED against the unchanged generator (2 failed of 206): the interface view (exact lines, order, truncation, "more" count, unknown dependency) and the bounds case (8 views, shared dependency shown once with both consumers, 240-character cut, no-contract wording, summary line). The third case, a module without allowed dependencies yields exactly today's two lines, was GREEN before and after (it is the byte-identity pin). The fourth case (happy path names the project's line bound and states no bare `1000 lines`) was written together with the guidance edit, not before it: a deviation from the strict order for that one case, disclosed here. It deliberately does not assert that `context-cost` is absent from the happy path (the happy path does not mention it today; a negative pin would trip the sibling lane that introduces that class). Existing case `FB3-PF-54` keeps every assertion; one assertion was ADDED to it (the interface view of `shared` reaches the generated skeleton through `runDispatchBriefing`, the end-to-end route), none weakened.

After the edit: `dispatch-briefing.test.mjs` 207/207.

## Pins and copies found (search by distinctive sentence in plugins, harness, templates, docs, roles, guardrails)

- Sentence "1000 lines per hand-written source file" / "preview what the check will say": exactly one occurrence, `happy-path.md` itself. No test pins it, no vendored or generated copy exists (`happy-path.md` is plugin-only; it is not in `generate-vendored-canon.mjs`'s manifest and has no repo-root original).
- Tests that read `happy-path.md` for other content, run unchanged and green after the edit: `lib/pins/happy-path-guide-names-only-existing-scripts.test.mjs` 6/6, `scripts/runner-capabilities.test.mjs` 6/6, `scripts/generate-runbook.test.mjs` 25/25, `scripts/onboarding-consent-mark.test.mjs` 16/16. None needed restating (QG-04: none).
- Text pins of the briefing's architecture line: only `dispatch-briefing.test.mjs` (`- Architecture, module ...`), unchanged. No vendored copy of `dispatch-briefing.mjs` or its test exists.
- Suites that drive the generator or a map fixture with dependencies, run unchanged one at a time in the clone: `lib/pins/consumer-approved-plan-reaches-the-first-item-host-commit.test.mjs` 9/9, `lib/pins/configure-verify-output-lacks-a-walkable-commit-route.test.mjs` 12/12, `lib/pins/three-runner-happy-path-with-two-po-approvals.test.mjs` 34 pass, 1 skipped, 0 fail. `lib/pins/claude-background-goldfish-is-host-committed-at-subagent-stop.test.mjs`: 17 of 18 pass; case (i) "a launch with NO run_in_background key ..." fails with `NGHF-PENDING-UNAVAILABLE` / `NGHS-PENDING-MISSING` in the clone AND, with the identical message, in the unmodified real checkout (base commit), so it is pre-existing in this environment and unrelated to this patch; not repaired (out of scope).
- A search for tests that enumerate the references directory without naming `happy-path.md` found none under `harness`; not searched exhaustively under `plugins`.
- Vendored-template sync check run from the clone: `check-vendored-template-sync.mjs` reports all six pairs OK; `generate-vendored-canon.mjs --check --root <clone>` passes.

## Not changed

The design block parser, the policy format, the concept-file schema, `architectureDesignTargets`, `baselineBoundaryPolicy`, `lib/architecture-design.mjs`, every architecture check file, the design course, the PRD template, the skeleton comment, `docs/usage.md` and `README.md`. The cut rule and the size figures of sections B and D.1 are not added anywhere (the PO has not decided the bounds). The happy path does not mention `context-cost` (that class does not exist in this base). The existing module line is untouched, including its own "Imports only within the module or from:" list, so the view only adds lines.

## Not proven

- Verified by the dispatch-briefing suite and the named pin suites only; no Full Verify ran and the Critic is a batch gate after this slice.
- The 240-character, 3-contract and 8-dependency figures are judgement bounds taken from section D.2 (8 dependencies) and chosen here (the other two); no measurement of briefing size at CRM scale was made.
- A real map with dependencies was not run end to end through `prepare-dispatch`; the cases use the same map-bundle object shape the generator already reads, and the existing fixture-map case still passes through `runDispatchBriefing`.
- The dispatch-briefing tests were run in a clone of the applied chain; the patch is checked by `apply --check` against the real HEAD only.

## Binding and order

Criterion binding AC-108 is the closest existing accepted criterion; the PRD and Spec are unchanged. Slice D of the architecture lane: slices A, B and C change `architecture-boundary-check.mjs`, `architecture-fitness.mjs` and their tests and are not touched here. The new test cases live in the existing registered `dispatch-briefing.test.mjs`; no new test file needs Verify registration beyond the held-patch check file.
