# c71-s — a non-technical audience in the PRD leads to a Spec user-guide criterion (W-U4, ADR-0105 addendum)

Delta `d98e9b63c..HEAD` of the slice clone. It applies only on top of candidate 70, the first C71 slices and ADRs, and every C71 slice through C71-P and C71-I2 (in that order); it does not apply to the bare repository HEAD. Binding: AC-264 is the closest existing accepted criterion; the PRD and the Spec are unchanged.

## What it adds

- `templates/prd.md`: the closed marker `Audience: non-technical (<language>)` in "User documentation (optional)", explained in prose with the example `Audience: non-technical (German)`.
- `templates/spec.md`: the closed criterion marker `[user-guide: <language>]` (what the guide covers, a `Journeys:` clause like any user-facing criterion), with one example inside an HTML comment so an unfilled template declares nothing.
- `lib/spec-user-guide-duty.mjs` (new, pure, writes/runs/fetches nothing): `inspectUserGuideDuty(prd, spec)` returns `not-applicable` / `covered` / `missing` (one-line repair naming marker and language). Comments are ignored in both documents; language compares case-insensitively; no audience is inferred without the marker.
- `lib/plan-handoff-readiness.mjs`: a ready result carries `advisories: [{code: 'PLR-HANDOFF-USER-GUIDE-MISSING', message}]` when the PRD next to the Spec (`<spec dir>/prd.md`) names the audience and no matching criterion exists. Never a refusal; an unreadable PRD yields no advisory.
- `lib/close-quality-readback.mjs`: a `missing` result is an open item of the existing `journey-coverage` row (status `missing`, evidence "user guide for non-technical readers in <language>: no criterion", remedy the repair); `covered` and no marker add nothing. New optional argument `prdPath` (default `specs/<feature>/prd.md`).
- ADR-0105: dated addendum 2026-11-29 (1 to 5, why W-U4, non-blocking readiness rule kept).

## Suite and case ids

`plugins/pipeline-core/lib/spec-user-guide-duty.test.mjs` (new, 8 cases): UG-1 .. UG-8. `close-quality-readback.test.mjs`: one new case, "C71 W-U4: a missing user-guide criterion is an open item of the journey-coverage row, never present" (23 cases now).

## RED / GREEN (inside the clone)

RED before the integration edits: UG-5 (`result.advisories` undefined: no finding) and UG-7 (journey-coverage `not-applicable` instead of `missing`: no open item), 6 of 8 passing. GREEN: spec-user-guide-duty 8 of 8, close-quality-readback 23 of 23, journey pin `acceptance-criteria-are-examined-as-whole-user-journeys` 13 of 13. The check test of this slice: patch exists and touches only the briefed files.

## Not changed / not proven

- No new row in the close readback: `QUALITY_ROW_IDS` and the pinned eight-row lists in `close-coordinator.test.mjs` stay valid, so the open item travels in `journey-coverage`.
- Follow-ups outside the write scope: a `harness/verify-suites.json` row and case-completion row for `spec-user-guide-duty.test.mjs`; kernel/inventory/architecture-map registrations; vendored template copies if a generator owns them; `scripts/close-coordinator-support.mjs` `readQualityRows` should pass the plan's `planPath` as `prdPath` (today only the conventional `specs/<feature>/prd.md` is read); a caller of `inspectPlanDeliveryHandoff` that should print `advisories` (`scripts/pipeline-state*`) is not touched.
- The full Verify run was not made. The readiness advisory was only run through the new suite, not through `pipeline-state.test.mjs`.
