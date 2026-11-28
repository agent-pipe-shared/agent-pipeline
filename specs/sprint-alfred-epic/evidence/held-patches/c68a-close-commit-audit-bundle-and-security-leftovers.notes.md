# c68a hotfix — the stage-0 commit check admits the close's own audit bundle, and a repeated close discards its own security scan leftovers

Order: this patch is a delta on the earlier c68a held patch (same files). Apply the earlier c68a patch first; this one does not apply to a checkout without it.
Criterion binding: AC-239 is the closest existing accepted criterion (fresh bounded attempt under its unchanged Spec text). The PRD and the Spec are unchanged.

## What it adds

Reported by an existing Windows consumer (0.7.0, candidate 68): a one-shot feature close passed all 17 stages, then its final close commit was refused by the commit-msg hook (`GIT-03-STAGE0-EXCEEDS-BOUND`, `GIT-03-STAGE0-PRODUCT-PATH-NO-FEATURE`), because the 38 files of the audit bundle the close writes under `audit-bundles/<feature>/` counted as product files.

- `lib/stage0-commit-footprint.mjs`: `STAGE0_COMMIT_GOVERNANCE_PREFIXES` gains `audit-bundles/` (commit time only, via `isStage0CommitExemptPath`; its doc comment names it). The Edit-time tripwire rule `isStage0ExemptPath` is unchanged. `close-commit-split.mjs` and `administration-documentation-paths.mjs` already class the directory as evidence of a candidate.
- `scripts/finish-feature.mjs`: the `ownOutputs` set of the `discard-own-leftovers` step also holds `evidence/security-latest.json`, `.v2.json`, `.v2.verdict.json` and `.diagnostics.json`, which the close's own baseline-security stage writes (one added list on the existing line; the file stays far below 1000 lines).
- Tests (RED first): in `commit-msg-hook-install.test.mjs`, a stage-0 commit of 38 files under `audit-bundles/feature-abc/<commit>/` with no active feature passes, one product file beside the bundle is still refused; the predicate is exact (`src/audit-bundles/`, `audit-bundles.js`, `my-audit-bundles/` stay product) and the Edit-time rule is not widened; the case-count pin goes from 34 to 36. In `finish-feature.test.mjs`, untracked leftovers of the four scan outputs no longer block the rerun (`discard-own-leftovers` runs).
- RED output (inside the clone, before the production edit): `finish-feature.test.mjs` case: `actual: false, expected: true` on the `discard-own-leftovers` stage assertion; `commit-msg-hook-install.test.mjs` cases CMI025/CMI026: `GIT-03-STAGE0-EXCEEDS-BOUND ... 38 non-exempt file(s)` and `isStage0CommitExemptPath(...)` false.

## Checks

- `commit-msg-hook-install.test.mjs`: 36 of 36 pass. `finish-feature.test.mjs`: 161 of 161 pass. `guard-maintenance-window-kernel-closure.test.mjs`: 1 of 1 pass.
- `close-path-e2e.test.mjs`: 9 of 9 pass.
- `c68a-close-commit-audit-bundle-and-security-leftovers.check.test.mjs`: the patch exists and touches only the four files above. `apply --check` against an integration clone holding the earlier c68a patch: exit 0.

## Not changed / not proven

- The scan output names are literals in `security-scan.mjs` (no exported constant exists), so the list in `finish-feature.mjs` repeats them; `security-latest.diagnostics.json` is the name published by `lib/security-scanner-diagnostics-publication.mjs`.
- Writers traced: inside the close run the four files are written only by its own stages, the candidate Verify producer (`verify-evidence-producer.mjs` lists exactly these four as its run outputs, `SECURITY_SCAN_OUTPUTS`, not exported and outside this scope, so the list is repeated) and the `security-scan` stage at `candidate-frozen`; the scan publishes the diagnostics sidecar into `evidence/`. push-prepare/push-init run the scan only outside the close.  a foreign dirty path is still never discarded (the rollback still requires every dirty path to be an own output).
- The Edit-time tripwire, product code, scripts and tests stay counted at commit time. The full Verify run was not made.
