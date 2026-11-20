# w432 - the briefing generator: pin update rule, one effort value, typed non-test check repair, added-test-cases sentence (candidate 33, slice C33-FR2, friction rows T17 (3)(4), T20 (2), T23 (5))

Criterion binding: AC-108 is the closest existing accepted criterion; the PRD and the Spec are unchanged. Slice source:
`specs/sprint-alfred-epic/plans/c33/po-topics.md` rows T17, T20, T23 (text only). Developed and tested in a sibling clone of the candidate 33
chain (base `8f03a650e`, chains B to J applied there); the patch is the diff of the one clone commit against that base.

## What

Files: `plugins/pipeline-core/lib/dispatch-briefing-build.mjs`, `plugins/pipeline-core/scripts/dispatch-briefing.mjs`,
`plugins/pipeline-core/scripts/dispatch-briefing.test.mjs` (five cases added, no case changed). `templates/prompts/goldfish-task.md` is NOT
touched: the template documents no package field, the generator owns every rendered sentence.

1. T17 (4), `validateBriefingPackage` + `renderGoldfishBriefing`: new OPTIONAL package string `pinUpdateRule` (one sentence on one line; a
   multi-line value is `DBG-PACKAGE-FIELD-TYPE` with its repair). Printed in section 4 right after the "Preserve existing acceptance
   examiners" line as "Pin update rule (stated by the briefing, the one exception to the line above): <rule>". Absent field: no line, the
   briefing is byte-identical. The two help texts (`BRIEFING_PACKAGE_FIELDS_HELP` is derived; the literal in `scripts/dispatch-briefing.mjs`
   help and its `build` paragraph) name the field.
2. T20 (2), new `assertJustificationEffort` called first in `renderGoldfishBriefing` (so `build` and `probe` both reach it): an effort the
   `modelWhy` states ("effort max", "max effort", "effort: max") must equal `generated.binding.effort`, the value of the "Model/effort" row.
   A contradiction is the typed refusal `DBG-MODEL-WHY-EFFORT-DIFFERS` naming both values and the repair (reword `modelWhy`, or change the
   configured Claude route in `pipeline.user.yaml`, with `effortEscalation` when above the route). A `modelWhy` that names no effort or the
   same effort is unchanged. The row is rendered by the binding (`generateDispatchBinding`, the Claude route effort or the agent
   definition effort); the rationale is free package text, so the guard is the single point that joins them.
3. T23 (5), `renderGoldfishBriefing`, `addedTestCasesSentence`: when the write scope holds a test file (`.test.mjs/.cjs/.js`) other than the
   check, the "Source binding" line of section 3 adds "Added test cases: test files named in the write scope are allowed (<files>); the check
   named here does not exclude them." No such file: byte-identical.
4. T23 (5), `scripts/dispatch-briefing.mjs` `DBG-CHECK-NOT-TEST`: the existing message (first words unchanged) now ends with a typed repair for a
   check another runner executes (vitest, pgTAP, a script): register `{"id","command"}` under `verifyImpact.baseline` in the project
   calibration, commit it, and name `command:<id>` as the check. A documentation-only module keeps its own existing repair text.
   `.test.mjs`, `command:<id>`, `document:<path>` forms: unchanged.

## Test-first (RED then GREEN)

Cases added to `scripts/dispatch-briefing.test.mjs` before the production edit, run RED on the unchanged code: 4 of 5 red (typed repair,
`pinUpdateRule` unknown key, effort contradiction accepted, no added-test-cases sentence). The fifth case (T17 (3)) was GREEN at this base, see below.
After the change: the whole suite 212 tests, 212 pass.

## T17 (3): already accepted at this base

`assertPackagePathsExist` accepts every named path that is in `newFiles` (PF-68), also one named only in `targeted` and the check. The new
case pins exactly the briefed shape (a new `*.test.mjs` named in `targeted` and listed in `newFiles` builds, lands in the write scope; the same
package without `newFiles` is refused `DBG-PACKAGE-PATH-MISSING` naming the `newFiles` repair). I could not reproduce a refusal for the listed
file; the peer's refusal was most likely a file named in `targeted` but not in `newFiles` (for example the path of the scratch-clone copy).

## Needs PO decision (not built)

T23 (5) first half: "an explicit alternative check form that names a runnable command and a result file" without registering the command.
The closed binding has exactly three check shapes (`.test` path, `document`, `command:<id>`: `validCheckForm` in
`lib/native-goldfish-host-return.mjs`, run by the host in `lib/native-goldfish-host-state.mjs`). A fourth shape is a new schema
and, worse, a command the host would run that no human registered (`DBG-CHECK-COMMAND-PATH-WRITABLE` keeps the command human-approved on
purpose). Recommendation: keep `command:<id>` as the one runnable form; this patch makes its registration discoverable from the refusal. If the PO
wants a per-dispatch command, it needs an ADR plus a binding schema version and a signature step.

## Not changed

Any briefing whose package has no `pinUpdateRule`, no effort named in `modelWhy`, and no extra test file in the write scope renders the same
bytes. No new schema, status value, writer or gate. No consumer project name, no machine path.

## Not proven

Suites run (one at a time, private TMPDIR): see the completion report. The effort guard matches the three spellings above only; another
phrasing of an effort (for example "at max") is not detected by design (too ambiguous to refuse).
