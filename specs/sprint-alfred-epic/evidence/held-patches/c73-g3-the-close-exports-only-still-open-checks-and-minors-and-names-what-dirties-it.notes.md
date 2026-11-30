# c73-g3 — the close exports only still-open checks and minors, and names what dirties the tree

Order: this patch is a DELTA on the held patch c73-int2 (head 26d79f26d). Apply c73-int2 first; `git apply --check` against a checkout without it fails by design (the patch edits the same files). The criterion binding is AC-264, the
closest existing accepted criterion; the PRD and the Spec are unchanged.

## What it adds (slice-map section "G3 close and acceptance")

- Item 1, CX9: `refreshOpenChecks` (lib/close-acceptance-record.mjs). A check the caller named that is nothing but "the Verify is pending" (`Full Verify pending`, `final verify: not yet run`, `pending: verify`) is dropped from the list the human is asked about and signs,
  because every acceptance is asked or signed after the close's own candidate Verify passed. The result names what was dropped (`verify.staleOpenChecksDropped`, stage `open-checks-refreshed`); the rerun command no longer carries it.
  Only a WHOLE check of that shape is dropped; "Full Verify pending and a real-device check" and every other text stay. Because the list changes before the request is built, the signed request and the acceptance record carry the refreshed list.
- Item 2, AG3: `resolvedMinorIdsOf` / `reconcileMinors` (lib/open-minors.mjs) and `reconciledMinorsOfEveryRound` (lib/close-own-output.mjs). The close reads the retained Critic course of the feature at HEAD (`resolveRetainedCriticCourseRecords`, the validated lineage);
  a finding id (`CRF-<packet>-<n>`) that a REVIEWED round (`no-findings` or `findings`) marked `fixed` is not exported to the handover or as a backlog item. The close line says how many were resolved. A course that cannot be read, a failed or pending round,
  `withdrawn` and `open` resolve nothing: every such minor stays exported. Seam for tests: `deps.resolveCriticCourseFn`.
- Item 3, F-4: already delivered by C73 S5a in the base (`qualityGapsOf`/`acceptanceQualityGaps`: the README skeleton is the `signing accepts:` line in the signature stop, the merged stop, the chat question and the closed-local summary, report-only). No change.
- Item 4, F:125: the clean-tree route and the "Verify reported status dirty" stop reasons (verify-candidate, verify-candidate-frozen) name each dirty file with its kind (`untracked docs/draft.md, modified src/a.js, deleted src/b.js`, at most 8);
  the compact stdout keeps the reason while the repair moves to stderr, so the name now travels where the agent reads it (`dirtyNamesOf`).
- Item 6, F:134 (measured from the code path, see below): `closeOwnOutputPaths` also counts an UNTRACKED file under `specs/<feature>/evidence/` that an earlier step left as the close's own class, so it is held out of the Verify's tree and given back (the close commit's `specs/<feature>` pathspec carries it) instead of reading as foreign dirt.
- Item 8, F:194: the `remoteSetup.next` line names the chain in order (remote add, promote in its own commit, security scan, push-init, the flow document) and keeps `repository-mode-promote.mjs`.

## Measured, not changed

- Item 5, F:190 (AGY hand commit): the close's pathspec is not missing the audit bundle: the close commit's pathspec lists `audit-bundles/<feature>`, and the closed-local follow-up commits exactly the paths the writer returned (POSIX paths, so no Windows separator mismatch).
  The AGY sequence in the finding (hand `git add` + `git commit -F`, then the second finish-feature) is the printed `commit-required` step of the close commit, which the close never runs itself; Codex's close committed the follow-up itself because that one the close does run.
  A refused follow-up commit already reports `written-uncommitted` with its reason and steps. No defect proven without the AGY transcript; nothing changed.
- Item 7, B20: already delivered in the base: `pipeline-state.mjs set-phase implementation` prints `ignoredLockfileWarning(dir)` (scripts/pipeline-state.mjs line 583, scripts/pipeline-state-c34-14.mjs line 92; pinned in lib/pins/approve-plan-materializes-the-chosen-adrs.test.mjs). The close-time twin stays in finish-feature-support.mjs. No follow-up needed.

## Not changed / not proven

- Item 6 is measured from the code path, not from the Codex transcript (not in the repository): the proven part is that an untracked review file that was already dirty at the start of the close was never held out of the Verify's tree. If the ten files were tracked-modified, they stay a person's work.
- A docs-only passing delta round also marks findings `fixed` in the lineage; the reconciliation follows the lineage as it is and does not tell a docs-only pass from a code pass.
- Entries already exported as `[open]` by an earlier close stay in the handover (the managed block never removes an entry); only new exports are reconciled.
- The stale-check drop is a whole-text match on one shape; a differently worded stale line ("verification outstanding") is not recognised and stays visible to the human.
- New cases went into finish-feature.test.mjs and open-minors.test.mjs, not into a new scripts/finish-feature-c73.test.mjs: the briefing's clone allow-list and the check name the existing files only, so no new test file needs registering.
- The full Verify run was not made.
