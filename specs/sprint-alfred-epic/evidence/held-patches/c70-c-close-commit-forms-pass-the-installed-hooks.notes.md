# C70 C — every commit form the close and the onboarding write is proven against really installed hooks

Test-only patch against `plugins/pipeline-core/scripts/commit-msg-hook-install.test.mjs`. Source of the finding: greenfield reports G1 (Antigravity) and X1 (Codex) of 2026-11-28 on the C68 stamp.
Criterion binding: AC-264 is the closest existing accepted criterion (fresh bounded attempt under its unchanged Spec text); the PRD and the Spec are unchanged.

## What it adds

Six cases in the suite (four positive forms, one `.gitleaksignore` todo, one negative case over all four), each in a fixture repository with the commit-msg hook (the suite's own `applyInstall`) AND the pre-commit hook (`pre-commit-hook-install.mjs` `applyInstall`) really installed, no active feature, the feature's file set staged
with synthetic content of realistic size, committed with exactly the message shape the writer produces. All four forms are admitted today, except one sub-case, which is a real defect and is kept as a `todo` case (see "Defect found").

| Form | Paths it stages | Message and trailers | Code path |
|---|---|---|---|
| Close commit (with the audit bundle) | `specs/<feature>/**`, `audit-bundles/<feature>/**` (case: 42 files, 2520 lines), the calibrated handover, `.gitleaksignore`, `backlog/items/*-open-minor-*.md`, an external result path, the state file | `chore(close): close feature <id>`; message file `scratch/commit-msg/writer-output.txt`, `git commit -F <file> -- <paths>`; trailers `AI-Assisted: true`, `Dispatch: stage-0 (elephant)` | file set `plugins/pipeline-core/scripts/finish-feature.mjs:764`, commit steps `plugins/pipeline-core/lib/writer-commit-capability.mjs:48-56` through `commitPaths` (`lib/finish-feature-close-messages.mjs:27-37`) |
| Close follow-up commit | the bundle's `proofs/follow-up*.json` and `proofs/NNN-<kind>.json` | `chore(close): add the evidence follow-up of feature <id>`; `git commit -q -m <subject> --trailer "AI-Assisted: true" --trailer "Dispatch: stage-0 (elephant)" -- <paths>`; refusal code `AB-FOLLOWUP-COMMIT-REFUSED` | `lib/finish-feature-close-messages.mjs:44-57` (`closeFollowUpOf`, commit at line 53) |
| Push-proof addendum after the push | new `proofs/NNN-<kind>.json` and `proofs/follow-up-NNN.json` in the existing bundle | `chore(pipeline): commit the audit-proof-followup output` (`writerCommitSteps`), `-F` message file, same two trailers | `plugins/pipeline-core/scripts/audit-proof-followup.mjs:47-50`; files from `lib/audit-bundle.mjs` (`prepareAuditProofFollowUp`) |
| `materialize-architecture` | `architecture/**` (fitness model, baseline, boundary policy, map), `docs/adr/NNNN-*.md`, `project/architecture-decisions.compiled.json` | `chore(pipeline): commit the materialize-architecture output`, `-F` message file, same two trailers | `plugins/pipeline-core/scripts/pipeline-state.mjs:672-678` (`withWriterCommitCapability`, command list `scripts/pipeline-state-c34-13.mjs:193`), steps `lib/writer-commit-capability.mjs:48-56` |

The negative case runs all four forms with one 100-line `src/app.js` added and asserts `GIT-03-STAGE0-EXCEEDS-BOUND` each time (the one distinct trailer of all forms is `Dispatch: stage-0 (elephant)`).
The suite's case-completion guard moves from 40 to 46 cases (a guard in the suite itself, updated for the six added cases).

## Defect found (not fixed: this dispatch writes tests only)

The close adds `.gitleaksignore` to its close commit when the postimage stop wrote an ignore line (`plugins/pipeline-core/scripts/finish-feature.mjs:766`, C29 C2). `.gitleaksignore` is not exempt at commit time (the exact-file set is `plugins/pipeline-core/lib/stage0-commit-footprint.mjs:68`), and after a close no feature is active, so the installed commit-msg hook refuses the commit:

`GIT-03-STAGE0-PRODUCT-PATH-NO-FEATURE: a Dispatch: stage-0 (elephant) commit touches the product path ".gitleaksignore" while no feature is active in Pipeline State (GUARD-DEVPLAN-NO-ACTIVE-FEATURE, ADR-0119).`

Change needed: add `".gitleaksignore"` to the exact-file set at `stage0-commit-footprint.mjs:68` (the commit-time exempt set only; the Edit-time tripwire stays as is), or decide that the close must commit it under another binding. The case `C70-C close commit with the .gitleaksignore line the close adds` is marked `todo` (the suite's `test()` helper gained a `todo` option, same shape as `skip`); it goes green once the file is exempt, and the `todo` mark then comes off.

## Suite case-completion row

Suite `plugins/pipeline-core/scripts/commit-msg-hook-install.test.mjs`: 40 -> 46 cases (45 pass, 1 todo, 0 fail). Six new cases are inserted after the audit-bundles exemption case, so the later ids shift by six; the new ones are the six titles beginning `C70-C` (CMI027 to CMI032; the Elephant registers them).

## Not changed / not proven

- No production code, hook or exemption changed.
- The close commit's state file (`project/pipeline-state.json` or the `.claude` one) and the `external result path` are exempt by prefix or exact name and are not staged in the fixture: a staged protected state file needs the writer's armed commit capability, which the fixture does not arm. The capability path is not proven here.
- The audit-bundle file names in the fixture are synthetic; the real bundle holds 38 to 40 files. The materialize-architecture file list is read from the exempt-path rule and the writer's description, not from a captured run of the verb.
- The RED step of test-first has no meaning for a test-only change against already correct behaviour; no RED evidence file was written.
