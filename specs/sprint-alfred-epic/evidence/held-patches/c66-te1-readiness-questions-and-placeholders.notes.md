# c66-te1 — the readiness reviewer asks about request coverage and in-spec contradictions (toil T21)

Apply order: this patch is a delta on top of the held patch c66-int (base 0365fcbc6110643ed87ebb94623e2254299b4dec). It does NOT apply to the real checkout until c66-int is applied first; `git apply --check` against the real HEAD alone is expected to fail. Criterion binding: AC-175 is the closest existing accepted criterion; the PRD and the Spec are unchanged.

## What it adds

- `plugins/pipeline-core/agents/readiness-reviewer.md`, two full-round checks next to the other per-topic questions:
  - Request coverage: is every clause of the original request (the intake or kickoff goal the package names) covered by at least one acceptance criterion? An uncovered clause is a question, never a blocking finding.
  - Contradiction inside the Spec: do two sections of the Spec contradict each other? Like a contradiction between documents (already blocking), it is a blocking finding naming both sections.
- `plugins/pipeline-core/scripts/pipeline-state.test.mjs`: one block at the end pinning the three sentences above in the agent text (it was RED before the edit: the file failed, 1 of 1 fail, exit 1; GREEN after).

## Why

In one greenfield run three readiness rounds never compared the Spec with the original request (browser-data deletion had no warning and no criterion) and missed a contradiction between two Spec sections.

## Not changed / not proven

- T26 (placeholder refusal `PLR-HANDOFF-PLACEHOLDER` in `inspectPlanDeliveryHandoff`) is NOT delivered: premise not reproduced. The shipped Spec template marks placeholders as `{{...}}`; every angle-bracket form in it (`<spec-basename>`, `<id>`, `<item>`, `<reason>`, `<base>`, `<tip>`) sits inside a code span as instruction text, and `templates/prd.md` is not a Spec. A `<lowercase-word>` refusal would therefore match no template placeholder. Open for the Elephant: decide whether to refuse unfilled `{{...}}` markers instead (a different form than briefed).
- Checks run in the clone: `pipeline-state.test.mjs` 1 of 1 pass (exit 0); `acceptance-criteria-are-examined-as-whole-user-journeys.test.mjs` 13 of 13 pass (exit 0). The reviewer is only prompt text, so its behaviour in a live round is not proven. An agent-definition change locks that agent until install. The full Verify was not run.
