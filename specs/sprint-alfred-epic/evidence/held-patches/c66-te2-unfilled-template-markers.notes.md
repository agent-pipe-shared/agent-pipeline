# c66-te2 — plan submission refuses a Spec with unfilled double-curly template markers (toil T26)

Apply order: this patch is a delta on top of the held patch c66-te1 (which itself sits on c66-int). It does NOT apply to the real checkout until c66-te1 is applied first; `git apply --check` against the real HEAD alone is expected to fail (it passes against a clone carrying c66-te1). Criterion binding: AC-175 is the closest existing accepted criterion; the PRD and the Spec are unchanged.

## What it adds

- `plugins/pipeline-core/lib/plan-handoff-readiness.mjs`: new typed code `PLR-HANDOFF-PLACEHOLDER` (in `PLAN_HANDOFF_CODES` and `HANDOFF_REPAIRS`). Right after the Spec is read, `inspectPlanDeliveryHandoff` scans the text outside fenced blocks (``` or ~~~) and single-line inline code spans for the template's own marker form `{{[A-Z0-9_]+}}`. Any hit refuses and names every marker with its line (at most 20, then "and N more"). The repair: fill or delete each marker, then submit again. A Spec with no marker behaves as before. Both callers (submit-plan, present-plan) pick the refusal up through `planHandoffRefusal`, no caller edit.
- `plugins/pipeline-core/scripts/pipeline-state.test.mjs`: cases R8 (marker in prose refuses with its line; the same markers in a code span, a backtick fence and a tilde fence do not; lowercase and spaced forms do not; 25 markers are capped at 20 with a count) and R9 (the shipped `templates/spec.md` refuses). Clean-Spec passes are covered by the existing R2 and the R8 clean case.

## Why

An Antigravity greenfield run let unfilled template placeholders reach plan submission; they were found only later. TE1 stopped because the briefed angle-bracket form matches nothing in the template, whose placeholders are double-curly markers.

## Evidence

- RED before the production edit: `pipeline-state.test.mjs` failed (1 of 1 fail, exit 1) with R8 and R9 added. GREEN after: 1 of 1 pass, exit 0.
- `acceptance-criteria-are-examined-as-whole-user-journeys.test.mjs` 13 of 13 pass (exit 0); `three-runner-happy-path-with-two-po-approvals.test.mjs` 37 pass, 1 skipped, 0 fail (exit 0). No pin fixture Spec carries a marker in prose.

## Not changed / not proven

- Difference from the briefing: the template also has free-text markers (`{{1 or 2}}`, `{{...}}`, `{{SPEC_PATH e.g. ...}}`, lowercase `{{slug}}`). Only the identifier form the briefing names is refused; those free-text forms are not detected. The template's top comment block (line 23 onward) also matches and is reported, which is intended for the template itself.
- Multi-line inline code spans are not recognised as code; a marker inside one is refused.
- Not run: the full Verify, the protected-path apply of the patch to the real checkout.
