# Design note G8 + X3: one landing command per wave (`land-wave`)

Read-only scout, 2026-11-28 (Explore, sonnet). Unverified by the Elephant beyond the cited lines; paths under `plugins/pipeline-core/`.

## Today
- Claude/Codex: SubagentStop host commit (`lib/native-goldfish-host-finalizer.mjs:770`), `wait-host-commit.mjs` (`:158`, checkpoint `:82-94`, stop-failed `:45-50`), recover `plan`/`apply --expect-sha256` (`goldfish-host-commit-recover.mjs:125-137, 343-351`), `routine-repair heal`.
- Antigravity per slice: `agy-native-integrate.mjs plan` (`:91`) -> `apply --expect-sha256` (keep-authorship `:332-361`, commit-dispatch-id `:368-384`, patch `:312-320`) -> hand-written attested request + `dispatch-record-write.mjs` -> `manage_subagents kill` (printed only, `:318`) -> `commit-pipeline-owned.mjs` (refuses `CPO-FOREIGN-CHANGES` on other dirt, `:127-132`; likely G8's repeated refusal).
- Codex prepare handshake is serial (`codex-native-dispatch-prepare.mjs:116-121`).

## Proposal `scripts/land-wave.mjs plan | apply --expect-sha256 <waveSha256>`
- Wave id = digest of ordered member ids; manifest `scratch/wave-<id>.json` `{dispatchId, briefing, handback, branch?}`; scope/runner from the briefing.
- Preflight: classify each member (host-committed / checkpoint / stop-failed / still-running / needs-integrate), clean index, no foreign dirt on member paths, block on overlapping running scope (`lib/running-goldfish-scope.mjs`); `waveSha256` over HEAD + ordered member tuples.
- Serial loop in one process, inner plan+apply back to back on current HEAD (as `commitThroughRecovery`, `agy-native-integrate.mjs:368`); refused member reported and skipped; dirt after a landing stops the loop.
- Idempotent: `findLandedCommit` (`goldfish-host-commit-recover.mjs:188`) + record check BEFORE the AGY plan (today `AGYI-NO-COMMITS` `:121` or an apply conflict); report `already-landed` / `record-only`.
- After the loop: one heal (only if nothing runs), one `commit-pipeline-owned --agent`, print kill ids. Compact receipt `pipeline.land-wave.v1`.

## Codex EPERM / shared index
Absorbable: one process makes all git calls; index conflicts classified up front (`lib/agy-host-commit-admission.mjs:229-233`); pre-start EPERM -> typed `LW-HOST-ROUTE-REQUIRED`, one escalated retry. Measure first: which spawn gets EPERM, whether SubagentStop runs inside the sandbox, cause codes of "missing native completion evidence" (`native-goldfish-host-finalizer.mjs:391`).

## Evidence
Host-observed records stay host-only (`lib/dispatch-record-write-core.mjs:250-252`); integrator attests only as today (`hostObserved:false`, generated attested request `goldfish-host-commit-recover.mjs:499-503`); receipt lists per member attested / host-observed / none. Guard: exact-argv catalogue entry (`lib/guard/constants.mjs:223-225`, `command-catalogue.mjs:22, 46`), no new raw git allowance.

## Slices
- S1 read-only `plan`: `scripts/land-wave.mjs` + test (core stays in scripts/, lib must not import scripts).
- S2 `apply` loop, idempotence, receipt: same two files; fixture pattern of `goldfish-host-commit-recover.test.mjs`.
- S3 guard + docs: `lib/guard/constants.mjs`, `lib/guard/command-catalogue.mjs`, `antigravity-native-dispatch.md`, `workflow-dispatch.md`, catalogue test. Optional S4 after the Codex measurement.

## Open questions (Elephant defaults in brackets)
1. Wave id derived from member ids [yes]. 2. Outer `waveSha256` replaces per-slice digests, inner ones recorded [yes]. 3. Refused member: skip and continue [yes, scopes are disjoint]. 4. land-wave runs heal and the pipeline-owned commit itself [yes, when nothing runs]. 5. AGY branch from the manifest [manifest, cross-checked with `git worktree list`]. 6. Codex attested records carry the stop-failure cause code [yes].
