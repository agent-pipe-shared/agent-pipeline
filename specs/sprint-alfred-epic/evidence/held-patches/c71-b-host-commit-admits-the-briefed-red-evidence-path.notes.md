# c71-b — the briefed RED evidence path and the host-commit admission (W6): premise not confirmed, two pinning cases delivered

Applies after the applied and stamped candidate 70 (the patch is a delta on it: it does not apply to a checkout that lacks candidate 70; `apply --check` was run against the C71 integration clone and gave exit 0, against the real repository it is expected to give exit 1 until candidate 70 is applied). Criterion binding: AC-264 is the closest existing accepted criterion; the PRD and the Spec are unchanged.

## What it adds

Only test cases, in `plugins/pipeline-core/lib/agy-host-commit-admission.test.mjs` (suite "Agy Host Commit Admission", 29 to 31 cases; its registered count assertion is raised from 29 to 31). No production change.

- `AHC30` measures the W6 premise against the real code on both sides: `redEvidencePath(pkg)` of `dispatch-briefing-build.mjs` (the path the briefing names) against `declaredRedEvidencePaths(binding)` (what the host derives from the stored binding), for the package shapes the generator can produce (spec under `specs/<feature>/`, nested spec file, no spec, feature name with a dot, mixed-case dispatch id). The named path is always among the derived ones, and a return that wrote it is admitted and never staged.
- `AHC31` pins the closed check: a path the package does not name (another capture file such as `<id>-green-evidence.txt`, another id, another feature, another spelling, another folder) still refuses with `AGY-HOST-COMMIT-PATH-MISMATCH` and is named in `detail.extraPaths`; the derivation yields nothing for an id with a separator, a newline or a dot segment, and takes no feature from a source path with a dot segment.

## Why no production change

- Probable cause of the triage (derivation misses the path the briefing names) is not reproducible: the generator (`dispatch-briefing-support-2.mjs`) writes `criterionLocator.sourcePath` from the same `--spec` that the briefing text reads as `pkg.spec`, refuses a spec path that is not `specs/<feature>/<file>` (`DBG-SPEC-PATH`), and only renders the RED path when a criterion is bound. The one divergence found is a spec path written with backslashes (the builder normalizes it, the host derivation does not), and the generator refuses that input before a briefing exists.
- The admission carries no field for a RED path: the briefing binding is a closed field set (`native-goldfish-host-return.mjs`, `exact(binding, validFields)`), so "the path the package names" cannot be read from it beyond the derivation that already exists.
- Committing the file with the Goldfish commit needs it in `allowedPaths` AND claimed in `changedPaths`; the dispatch record's `changedFiles` comes from the claim (`native-goldfish-host-finalizer.mjs`:578). Admitting an unclaimed file in the admission would break `AHC18` (the evidence file is never part of the admitted set) and leave the commit with a path the record does not cover.

## Likelier cause, outside this write scope

The briefing's capture line (`dispatch-briefing-build.mjs`:610) tells the Goldfish to capture EVERY check with `capture-evidence.mjs --out <evidence file>` and leaves the file name free. Every such file other than the one `<id>-red-evidence.txt` is an untracked path the host cannot derive, so the return is refused (`AHC31` pins that this stays refused). A fix needs the package builder: name one exact evidence file per capture and carry it into `allowedPaths` and the check `dependencies` (`dispatch-briefing-support-2.mjs`:208 and :664) and into the scope clause (`dispatch-briefing-build.mjs`:587-595 and :805). The refusal also cannot name the expected path today: `sanitizeStopFailureDetail` (`native-goldfish-host-finalizer.mjs`:356) keeps only `paths`, `stagedPaths`, `extraPaths`, `missingPaths` and `outsideAllowed`, and the hook message prints only those.

## Checks

- RED: none exists. Both cases pass against the unchanged production code, as they must when the premise does not hold; no missing-behaviour assertion could be written without inventing one.
- `plugins/pipeline-core/lib/agy-host-commit-admission.test.mjs` in the clone: 31 of 31 pass (29 existing, `AHC30`, `AHC31`).
- The check test of this file: the patch exists and touches only the two admission files.

## Not changed / not proven

- No change to the builder, the finalizer, the binding schema or the admission. The Windows greenfield transcript was not available, so which path the 13 refused returns actually left untracked is not measured.
- The case-completion row of the suite `agy-host-commit-admission-tests` (new ids `AHC30`, `AHC31`) is a registry outside this write scope: the `caseIds` list of that suite in `harness/config/verify-case-completion-augmentations.v1.json` (row at line 2057) still has to gain the two ids; `harness/scripts/verify.mjs`:267 and `harness/config/verify-case-completion.v1.json`:26 name the suite and were not read further.
- The full Verify run was not made.
