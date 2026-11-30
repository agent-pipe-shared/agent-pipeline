# c72-w6gs: the two GST33 closure exceptions become a documented-intent rule, and GST33b machine-pins their read entry points

Applies on top of the full C72 chain through W6-CB2 (the patch is the delta from that chain; it does not apply to the repository before the chain is). It edits one file, `plugins/pipeline-core/hooks/guard-gate-strength.test.mjs`.
Criterion binding: AC-264 is the closest existing accepted criterion; the PRD and the Spec are unchanged. Decision: decision-ledger row GST33b (PO 2026-11-30, option c) with D89.

## What it changes

- `GST33_ACCEPTED_EXCEPTIONS` keeps exactly its two paths (`lib/critic-course-admission.mjs`, `lib/dispatch-budget-launch-observation.mjs`). Each entry drops `due` and carries `reason`, `owner`, `decision` ("D89 + C72 GST33b, PO 2026-11-30") and `intendedWrite`.
  For the course admission, `intendedWrite` names the measured path: on Windows `readCriticCourseAdmission` reaches `assertFeatureCriticReviewUnitOwnership` in `lib/critic-generic-batch.mjs`, whose `context()` may repair the owned private directory ACL
  (`repairOwnedWindowsPrivateDirectory`, `ensureAgentPipelineRoot`). For the launch observation it says none.
- The comment block above the map states a documented-intent rule without a due date instead of an expiring exception; the one-line comment in `walkPluginLocalSource` follows.
- GST33b keeps its case id. It asserts: at most 2 entries; each path exists; reason, owner, decision and intendedWrite are non-empty; no entry has `due`; AND a machine proof over the real walk. The new `GST33_EXCEPTION_READ_ENTRY_POINTS` is an explicit allow-list per excepted path,
  measured from the clone: ten names for the course admission (`COURSE_EVIDENCE_GAP_CODES`, `classifyRegisteredEvidenceOnlyCommits`, `criticCourseDeclaresPredecessor`, `criticCourseParentDetail`, `criticCourseParentRepair`, `criticCourseRepair`,
  `deriveCriticCourseRegistrationCommit`, `locateCourseEvidenceGap`, `readCriticCourseAdmission`, `resolveRetainedCriticCourseRecords`) and one for the launch observation (`readDispatchBudgetLaunchObservation`). Every file the walk visits for every
  `GATE_STRENGTH_SHELL_READ_ONLY_SCRIPTS` entry (61 files today; the preflight, `lib/critic-dispatch-carry-read.mjs`, `lib/review-admission-read-support-1.mjs` import from these modules) may import only those names. The allow-list must equal the names actually imported, so an unused name cannot widen it.
- The proof is shown sensitive in the same case: a write-capable name, an alias onto a read name, a multi-line import with an extra name, a namespace import, a default import, a side-effect import, a re-export and a dynamic import of an excepted module each fail; an allow-listed name, a commented-out import and another module do not.
- GST33 and GST33c are unchanged. The case count is unchanged, so the case-completion augmentation file needs no change.

## Test-first

RED: the new GST33b written against the original data failed on `lib/critic-course-admission.mjs needs a non-empty decision` (evidence file `evidence/C72-W6GS-THE-PREFLIGHT-CLOSURE-EXCEPTIONS-ARE-A-DOCUMENTED-INTENT-RULE-red-evidence.txt`). GREEN after the data and comment change.

## Not changed / not proven

- No product code, no third exception, no wider walk skip. GST33 still does not descend into the two modules; the proof pins what is imported from them, not what the named entry points do. Their write behaviour is documented in `intendedWrite`, not machine-proven.
- A dynamic import with a non-literal specifier cannot be resolved by a source scan and is not covered (the same limit as the GST33 walk itself).
- The full Verify run was not made; only `guard-gate-strength.test.mjs` and the patch shape check were run.
