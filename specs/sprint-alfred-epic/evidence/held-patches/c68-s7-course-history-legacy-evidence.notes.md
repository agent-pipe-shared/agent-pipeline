# c68-s7 — the Critic course history passes over a legacy candidate-evidence entry outside `evidence/`, and the course reader names its refusal code (candidate 68, consumer finding 7)

Applies on the applied C67 chain at `8355382c6` (no other held patch is touched: the four files are production and test files nobody else edits in this batch).
Criterion binding: AC-108 is the closest existing accepted criterion (the Critic course admission); the PRD and the Spec are unchanged.
PO tile: consumer finding 7 is delivered in C68.

## What it adds

- `lib/critic-course-admission-support.mjs`, `retainedV2`: an entry of class `candidate-evidence` whose path lies OUTSIDE `specs/<feature>/evidence/` is passed over (not registered, not counted, not read as lineage) when, and only when, it is well-formed
  (`goodEvidence`), its blob at that snapshot matches its digest and the blob is neither a lineage record (`lineageSchema`) nor a course alias (`pipeline.critic-course-alias.v1`). The new helper `legacyOutsideEvidence` does the check; it applies in every
  snapshot including the commit itself (the entry may still be in the HEAD manifest). Every other outside-path entry (malformed, digest mismatch, blob unreadable, lineage, alias) still fails `CCA-REGISTRATION-SHAPE`, exactly the code it failed with before.
  An inside-path entry keeps its own codes (`CCA-EVIDENCE-DIGEST` and the rest). `registeredArtifact` is untouched and keeps refusing an outside path; only lineage rows reach it.
- `lib/review-admission-read-support-1.mjs`, `defaultReadCourseHistory`: the `continue` stays (a feature without a course legitimately throws), but the refusal code of a feature whose history failed is remembered (at most three features; a directory without
  a manifest, `CCA-MANIFEST-READ`, is no package and stays silent). When no course is found the reader returns `{ unreadable: [...] }` instead of `null`, and `courseChainFinding` appends it to its text:
  `the Critic packet is no round of a registered Critic course (the course history of feature <id> could not be read: <CODE>)`. A custom reader returning `null` or an array is unchanged; no failure becomes a hard failure.
- Cases: `critic-course-admission.test.mjs` (4 new, CCA111-CCA114: (a) pass-over in an early revision and in the HEAD manifest, with the derived history byte-identical to the one without the entry; (c) lineage and alias blob outside the path still `CCA-REGISTRATION-SHAPE`, in HEAD and in an early revision;
  (d) malformed, mutable, not retained, bad or mismatched digest, missing blob, a blob that is in the early revision but gone at HEAD while the manifest still lists it, and an escaping path still fail; an inside-path digest mismatch keeps `CCA-EVIDENCE-DIGEST`). `check-critic-skip-coverage.test.mjs` (4 new, next to the N35 course-chain cases; the existing `n35Repository` fixture got two optional parameters, `feature` and `legacy`):
  (a)/(b) the whole `evaluateReviewAdmission` path (default course reader, an untracked addendum of `old-feature` naming its last round) is covered, with the legacy entry registered in an early revision only and still present in the HEAD manifest; the legacy fixtures also hold `specs/new-feature` (a package without a course, the feature the admit runs for) and `specs/no-manifest`, so the reader's walk over several features is exercised;
  (c)/(e) a lineage blob at the outside path still refuses and the text names `CCA-REGISTRATION-SHAPE` for `old-feature` only (neither `new-feature` nor the manifest-less directory is named); a feature without a course keeps the plain text. The admit CLI itself was not driven; `evaluateReviewAdmission` with the default reader was.
- Both readers of the course history return shapes tolerate the new `{ unreadable }` value: `courseReceiptFinding` (the text) and `postReviewCarryAddendumFinding` in `lib/critic-dispatch-carry-read.mjs` (guards with `Array.isArray(history)`, so the object reads as "no course" there, as `null` did).

## RED before the fix (run in the clone against the original code)

- `critic-course-admission.test.mjs --name "C68 S7"`: 4 tests, 1 fail (CCA111, case (a): the entry failed `CCA-REGISTRATION-SHAPE`); the lineage/alias/malformed/inside-path cases passed already (they pin that the fail-closed behaviour is unchanged).
- `check-critic-skip-coverage.test.mjs --name "C68 S7"`: 4 tests, 3 fail: both pass-over cases (`ok` false, finding `the Critic packet is no round of a registered Critic course`) and the code-naming case (text without the code).

## Checks (run in the clone at the final state, one suite at a time)

- `critic-course-admission.test.mjs`: 114 of 114 pass (4 new). `check-critic-skip-coverage.test.mjs`: 65 of 65 (4 new). `session-critic-finalizer.test.mjs`: 147 of 147.
  `pins/close-coordinator-refuses-a-required-critic-without-evidence.test.mjs`: 41 of 41.
- `guard-maintenance-window-kernel-closure.test.mjs --full`: still exactly the 3 base violations (register-feature-package -> commit-pipeline-owned, critic-route-assurance -> codex-critic-launch-route, commit-pipeline-owned -> running-goldfish-scope); none involves the changed files, and no import was added to a kernel file.
- `c68-s7-course-history-legacy-evidence.check.test.mjs`: 3 of 3 (the patch is non-empty, `git apply --check` against the repository root exits 0, it touches only the four named files).
- Production file lengths: `critic-course-admission-support.mjs` 489, `review-admission-read-support-1.mjs` 819 lines (bound 1000). The output of the targeted runs is printed by the clone-slice runner; no `capture-evidence` file was written.

## The other callers of `retainedV2` (the pass-over is correct for each)

- `deriveRegisteredCourseBases` (lib/critic-course-admission-support.mjs, base derivation, about line 101): reads `.rows` (lineage rows) only; a legacy verify entry contributes none.
- `resolveRetainedCriticCourseRecords` (same file, about line 241): `.rows` only; this is the reader of `defaultReadCourseHistory`, of `critic-dispatch-carry-read.mjs`, `spec-addendum-coverage.mjs` and `critic-lapsed-findings.mjs`, which all treat a throw as "no course" and now find the course.
- `lib/critic-course-admission.mjs` about lines 528 and 529 (the alias history: the original feature and each alias feature): `.rows` only, the combined history is built from lineage records.
- `lib/critic-course-admission.mjs` about line 824 (alias genesis): `history.rows[0]` only.
No caller reads the manifest of the returned value or needs the outside-path entry.

## Deviations / choices not named in the briefing

- The refusal text names at most three features, in `specs/` listing (alphabetical) order, and stays silent for `CCA-MANIFEST-READ` (a `specs/` directory without a manifest has no package and always throws it). Both limits are mine, to keep the text short and free of noise; the cap can hide a later feature.
- The blob of an outside-path entry is read and compared at EVERY snapshot that lists it (no cache of an earlier pass), as the briefing words it ("at that snapshot"); this costs a few extra git reads per legacy entry and snapshot, inside the existing 512-snapshot bound.
- Any failure while checking an outside-path entry (unreadable or non-regular blob, digest mismatch) is reported as `CCA-REGISTRATION-SHAPE`, the code the entry failed with before, not as the blob's own code.

## Not changed / not proven

- `resolveRegisteredCriticCourseHistory` (the v1-only reader, used by `deriveRegisteredCriticCourseSource` and the runtime admission) has the same `CCA-REGISTRATION-SHAPE` check on an outside path and was NOT changed: the briefing scopes `retainedV2` and the close-gate reader only. A consumer whose course is read through that v1 reader still stops on such an entry; that is a separate slice if it matters.
- The registration route (`feature-package-registration.mjs`, `FPR-VERIFY-PATH`) and the admit decision are unchanged; only the reason text gained the code.
- A legacy entry whose own blob is unreadable at a snapshot, or mismatched, is not passed over (fail closed, never repaired); nothing rewrites the pushed history.
- The consumer repository was not available; its state was rebuilt in a fixture repository with neutral names. A real consumer run (and the full Verify, and the Critic batch review) is not done here.
