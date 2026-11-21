# w571 — the boundary check implements the test-import rule, option O1 (candidate 33, C33-O1, ADR-0109)

Stacked on the candidate 33 chain (base `a5109f79`, after trust-anchor slice 6): it does not apply to a plain checkout, so the check file reports its apply case as SKIPPED ("stacked slice, base a5109f79"), never failed.
PO decisions D-2 and D-4 of 2026-11-20 (Q-TEST option O1 with an ADR; no new key in `architecture/boundary-policy.json`, no new concept front-matter field). Criterion binding: AC-108 is the closest existing accepted criterion; the PRD and the Spec are unchanged.

## What it changes

- `plugins/pipeline-core/scripts/architecture-boundary-check.mjs` (shipped to consumer projects, run in their Verify):
  - A relative import FROM a test file is no `forbidden-dependency` finding against `allowedDependencies` any more. It still counts as an edge of the module graph (`edges`, so `measuredDependencies` reads as before), for the `reaches` list of the contract-bypass report, for the ownership of the test (unchanged), for the size reports and for the file and line counts of its module. An import that leaves the project (`../` past the root) stays a finding for a test, exactly as for any file.
  - Test-support names (`*.fixture.<ext>`, `test-*-fixture.<ext>`, `TEST_SUPPORT_NAME`) count as test files for exactly two purposes, through one new predicate `isTestOrSupportFile`: the import rule above and the exemption from the hard line bound. The shared `isTestFile` predicate is NOT changed, so the ownership derivation, the mirrored-stem table, `unowned-path`, `ambiguous-ownership` and the size reports (`rows[].test`) read such a file exactly as before. A look-alike name (`fixture.mjs`, `fixtures.mjs`, `my-fixture.mjs`, `test-fixture.mjs`, `test-y.mjs`) stays a source file.
  - Two comments updated; nothing else changed (generated-artifact rule, exceptions and their staleness, the HTML `<script src>` rule).
- `scripts/arch-release-numbers.mjs`: the name rule of row 4 is one helper (`isTestSupportName`, same condition) and row 5 (folder pairs, without test files) applies it to the importing and the imported file; the row text says so. This is needed because the check no longer marks these files as test rows.
- `docs/adr/0109-the-boundary-check-implements-the-test-import-rule.md` (accepted, 2026-11-21; implements ADR-0107 Decision 4, delivers the check change that Decision 5 names as a prerequisite of T2) and its row in `docs/adr/README.md`.
- Cases: `architecture-boundary-check.test.mjs` O1-01 to O1-06 (upward test import is no finding, the same import from a source file is; test-support names are exempt and look-alikes are not; an out-of-project import is a finding for a test and a test-support file; a derived-owned test and a two-module test; a tree without test files reports exactly what it did, as a golden comparison; a test-support name changes nothing else: an owned one still mirrors its stem, an unowned one stays unowned); `arch-release-numbers.test.mjs` REL1-06.

## Why this reading of the "declared test surface"

ADR-0107 Decision 4 says "checked only against that module plus an explicitly declared test surface". The plan forbids a new key (the policy key set is closed; an older plugin answers `policy-invalid` to an unknown key) and a new concept field, so nothing can be declared. The simplest default-compatible reading, and one the plan's compatibility table names ("or does not check test imports at all"), is the empty declaration: a test's imports are not held to `allowedDependencies` at all, while ownership, sizes and the edge graph still see them. ADR-0109 Decision 1 states it.

## Compatibility (loosening only)

No key, no field, no schema, no status, no rule. A tree that passes under an older plugin passes under this one; an older plugin stays stricter and is never refused for it. Findings only go away (a test's or test-support file's `forbidden-dependency`, a test-support file's `over-line-bound`); none is added and none changes its rule. Measured on the clone tree (2471 source files): the unchanged check and the new check report the identical 41 findings (all `over-line-bound`, base state of the stack), 1264 hand-written and 1207 test files in both.

## Deviations and existing cases updated

- The briefing's "edges graph marked as test edges" is NOT built: test edges stay in `edges` and `measuredDependencies` unmarked, as before. A marker would add a field to the measurement; `measuredDependencies` is only reported and no rule reads it (ADR-0109 Decision 2 says so).
- Three existing cases pinned the old reading that a test's upward import is a finding; they now assert the new reading and keep every other assertion (the same import from a source file is still refused, the derived owner still counts the test, the exception is still used and never stale): M3-03 (retitled; no other file names the old title), the "dropped exception" line of M3-04, and the "importing" line of ABC19 (which also gains the out-of-project case for a long test). Case O1-02 first asserted `rows[].test` for the test-support names; after review of the briefing ("sizes identical") it asserts the opposite (they stay hand-written rows), which is the same requirement read correctly, not a weakening. No case was skipped or deleted.

## Numbers (`node scripts/arch-release-numbers.mjs <root>`, rows 4 and 5)

| row | before (base a5109f79, as measured by the coordinator) | after |
|---|---|---|
| 4 lib and lib/guard imports of scripts/ and hooks/ | 0 edges from 0 files | 0 edges from 0 files |
| 5 mutually importing folder pairs, without / with test files | 1 pair (lib <-> scripts, held by the fixture files) | 0 (15 with test files) |

Rows 6 and 7: 0 unowned paths, 0 forbidden-dependency findings. Boundary check over the clone tree: before (the check of the real checkout, run on the clone tree) 41 findings, 29 excepted, exit 1; after 41 findings, 18 excepted, exit 1. The 11 fewer excepted are `forbidden-dependency` exceptions on test files (`lib/pins/*.test.mjs`, `lib/po-gate-authority.test.mjs`, five scripts tests) that are now stale (`staleExceptions`, never a failure); dropping them from the policy is left to the map transaction T2, which owns `boundary-policy.json`. Row 1 was not measured on the base.

## Checks (each run alone, in the slice clone with a private TMPDIR)

- `architecture-boundary-check.test.mjs` 78 of 78 (RED first: O1-01, O1-02, O1-04 failed against the old code; O1-03 and O1-05 pass before and after by design; O1-06 is a guard that the predicate stays narrow). `arch-release-numbers.test.mjs` 6 of 6 (REL1-06 RED first). After the final change: `verify-evidence-producer` 63/63, `architecture-design` 38/38, `check-adr-consistency` 1/1. Earlier in the same slice (the check change since touched only the predicate scope): `arch-measure-summary` 1/1, `architecture-verdict-label` 10/10, `module-inventory` 29/29, `architecture-fitness` 75/75, `check-verify-suite-registration` 1/1, `check-doc-reconciliation` 1/1.
- Check file: 3 pass, 1 skipped (the apply case), 0 fail.

## Not changed / not proven

- `architecture/boundary-policy.json`, `architecture/fitness-model.json`, the concept files, the overview and `governance/observation-doc-governance.json` are untouched.
- Red, outside the write scope: `check-observation-governance` (1 case) and `check-doc-contracts` (3 cases) report `OG-DOC-UNCLASSIFIED` for ADR-0109 (the classification list is `governance/observation-doc-governance.json`, which names ADRs one by one up to 0106) and the plan link as "not tracked" in the clone. The same findings are raised for ADR-0107 and ADR-0108, which this slice does not touch, so they are red without it; ADR-0109 needs its entry in that file where 0107 and 0108 get theirs. Not compared at the w491 clone.
- Nine more files match the test-support names beyond the seven briefed ones: `test-design-workflow-fixture.mjs`, `test-hgo-cli-pty-fixture.mjs`, `codex-advisor-host.fixture.mjs`, `codex-readiness-finalization.fixture.mjs` and five `signing-disclosure-sweep/*.fixture.mjs`. Their importers are tests, or `signing-disclosure-sweep/*-cases.mjs` files that only `signing-disclosure-sweep.test.mjs` imports: a test-only chain, no product file; and the briefed seven have no non-test importer at all (`guard-maintenance-window.mjs` only names `project-uninstall.fixture.mjs` in a path list). I read that as the STOP condition not applying; the PO should confirm if a stricter reading was meant. `scripts/codex-critic-actual-fixture.mjs` has a fixture name but matches neither briefed name and stays a source file.
- The full Verify run was not made. Journey coverage: not applicable (no user-facing criterion).
