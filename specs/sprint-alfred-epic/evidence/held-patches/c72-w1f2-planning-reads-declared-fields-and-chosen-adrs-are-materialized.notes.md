# c72-w1f2 — planning surface from declared design fields, create-adr names the map bind step

Applies on the applied chain at `76c3679a0` (the clone base). Source binding: criterion AC-264 is the closest existing accepted criterion; the PRD and the Spec are unchanged.
Field findings: `specs/sprint-alfred-epic/plans/c72/intake-findings.md` rows B14, B29, C2, C3.

## What it changes

- B14: `extractPlanningSurfacePaths` (`lib/architecture-entry-readiness.mjs`) returns the declared `implementationSurface` of the PRD's single `pipeline-architecture-design` block, verbatim (deduplicated, sorted), when that block parses and lists at least one string path. A path-looking token in prose (for example `architecture/adoption-state.json` in a sentence) no longer joins the surface in that case. With no block, an unreadable block, or a block without a surface list, the previous prose scan is unchanged (the C44 case still pins it). The `ARCHITECTURE-FITNESS-REPAIR` guidance now says where the surface comes from (the declared field, or prose tokens when there is no readable block) and how to repair a prose-token surface.
- C3: `create-adr.mjs --modules` with no `architecture/map` now says to bind the map first and prints the exact `pipeline-state.mjs materialize-architecture` command; with a map that has zero modules it refuses with `architecture/map has no modules yet` and the same command (before: `module ids not in architecture/map: x; known: ` with an empty list).

## RED first (quoted from the clone run before any production edit)

- `B14: with a design block ...`: actual `[ 'architecture/adoption-state.json', 'src/a.js', 'src/b.js', 'src/prose-only.js' ]`, expected `[ 'src/a.js', 'src/b.js' ]`.
- `B14: the fitness repair names ...`: guidance did not match `/implementationSurface/`.
- `C3` (both cases): `--modules needs the physical architecture map ... create the proposal after the map is materialized` (no command), and `module ids not in architecture/map: alpha; known: `.

## Checks (clone, one suite at a time)

- `architecture-entry-readiness.test.mjs`: 47 of 47 pass (three new `B14` cases).
- `pins/greenfield-architecture-entry-names-materialization.test.mjs`: 7 of 7 pass (two new `C3` cases; there is no `create-adr.test.mjs`, so the cases live in this pin suite, which is in the write scope).
- `c72-w1f2-...check.test.mjs`: the patch applies to the real HEAD and touches only briefed files.

## Not changed / not proven

- B29 (chosen drafts materialized by approve-plan): NOT delivered, follow-up. approve-plan runs as a state-authority companion; `materializeArchitectureDesign` in `scripts/pipeline-state.mjs` (about line 934) refuses any execution whose companion entry is not `materialize-architecture` (`SDC-AUTHORITY-CAS`), so calling it from the approve-plan tail in `pipeline-state-c34-14.mjs` (about lines 842-854) would fail. It needs a change in `pipeline-state.mjs` (outside this slice), plus the close check the finding asks for (a refusal at close is out of scope here). No RED was written for B29, and `inspectAdrDraftBindings` is unchanged. Today the sanctioned route stays: `approve-plan` prints `materialize-architecture` as the next agent step when the design requires it.
- C3 `ADR-DRAFT-UNBOUND` (`pipeline-state-c34-14.mjs` ~141): the refusal already printed the full `bind-adr-proposals.mjs` command at the base; unchanged.
- C2 `DRC-OUT-PARENT-MISSING`: `missingParentMessage` and the unusable-directory refusal already point to the feature's specs folder at the base; unchanged. `DBG-DESIGN-REVIEW-NOT-GENERATED` wording ("critic" for a readiness dispatch) lives in `hooks/guard-dispatch.mjs`, `lib/dispatch-policy.mjs` and `lib/design-review-briefing.mjs`, not in a file of this slice: follow-up. `DRC-FINDINGS-SPLIT` unchanged (rule change).
- Other callers of `extractPlanningSurfacePaths` (`lib/guard/entry-gates.mjs`, `lib/rigor-lifecycle.mjs`) inherit the declared-field rule; their suites were not run.
- `architecture-entry-readiness.test.mjs` grew by three cases and the pin suite by two: a case-completion row may be needed (follow-up). Full Verify not run.
