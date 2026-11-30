# c73-g7c: helpers that earlier C73 slices landed are wired into the readbacks that need them, the Codex prepare prints its wait command, the transcript audit keeps child refusals, and the briefing builder warns on an unjustified deep tier

Base: `50844bb5a08b5e808fdfa22494d9998e363cde34` (c73-int2 head). Built in the slice clone `scratch/agent-out/c73-g7c`, one commit on top of that base (`80e92cc6a`).
Required order: apply the held patch chain up to c73-int2 head `50844bb5a` first, then this patch. `git apply --check` against the real checkout alone is expected to fail; against the c73-int2 clone it printed exit 0.
Closest criterion: AC-264 is the closest existing accepted criterion. The PRD and the Spec are unchanged.

STATUS: implementation complete in the clone for the items below, targeted checks green. No full Verify, no Critic review, no PO acceptance.

## What the patch changes

1. G1 (`scripts/codex-native-dispatch-prepare.mjs`): the `prepared` answer carries `hostCommitWaitCommand` (the exact command from `hostCommitWaitCommand()` of `lib/native-goldfish-stop-outcome.mjs`, `after` = the preparation time) and the `next` text ends with one sentence naming it. Codex has no PostToolUse hook, so the prepare output is where it can be printed.
2. G9a (`scripts/runner-transcript-recovery.mjs`): `childEntry` carries the parsed records as a non-enumerable property (never serialised), `auditRunnerTranscripts` passes the child record sets as the 4th argument of `auditDigest`, and the child list keeps each child's `usage`.
3. G10a (status text): `lib/pipeline-start-preflight-observe-core.mjs` puts `statusText` (from `governanceScopeStatusText`, an invalid observation reads as unverifiable-active) into the governance activation answer; `scripts/governance-scope-diagnose.mjs` adds the same `statusText` to an observed diagnosis.
4. G6 (`docs/audit-bundles-technical.md`): both places now say a signed human-guard override keeps its verified public proof (the five public fields) in the `authorized` event of the override ledger (`lib/human-approval-trace.mjs` `readRetainedOverrideProofs`, written by the shared authorize-by-signature path, whichever runner armed it) and is carried under `proofs/`; only a capability without a retained proof is a `PROOF-NOT-RETAINED-IN-CAPABILITY` gap.
5. Item 7 (`scripts/dispatch-briefing.mjs`): new exported `deepTierWarnings(pkg)`, added to the build and probe warnings. A `goldfish-deep` package whose `modelWhy` names none of the reserved classes (design latitude, authoring a new test suite or the verify, guardrail / hook / canon authorship, class-high / high risk) gets `DBG-DEEP-TIER-UNJUSTIFIED`, naming goldfish-implementor as the default. Warning only.
6. New test file `plugins/pipeline-core/lib/c73-wiring-follow-ups.test.mjs` (6 cases). It is NOT registered in the Verify suite list: the Coordinator registers it.

## Already delivered in the clone (verified, skipped)

- S4d: `lib/feature-package-registration.mjs` line 887 already forwards `prefilled` (which holds `provenance`) and `newSincePreviousRound` into the `delta-skeleton-written` answer; pinned in the new test so it stays.
- R2: `PROJECT_IGNORE_SEED` in `lib/project-onboarding-v3-c34-1.mjs` already carries `/.claude/.proof-wait-stop-*.json`; the hook still writes there on Claude (`hooks/proof-wait-stop-check.mjs` line 37); pinned.

## Not changed / follow-ups

- G10a `lib/close-quality-readback.mjs`: NOT wired. `formatSecurityCoverageLine` lives in `scripts/security-scan-cli-support.mjs`; a lib file must not import scripts (layer order). It has to move into `lib/security-close-status.mjs` (owned by the G13 slice, outside this write list) and be re-exported from the script; then the readback appends it before the scope note (existing readback cases carry no coverage record and stay unchanged). Follow-up.
- Codex runner reference text (`skills/pipeline-start/references/happy-path.md` / `config/runner-capabilities.json` Codex cell) should mention `hostCommitWaitCommand` in the prepare answer: outside `write`, follow-up.
- `statusText` is additive; no existing key changed.

## Not proven

- No real Codex run; the Codex prepare change is pinned at source level (a full prepare needs the guard-dispatch fixture of `hooks/guard-dispatch-native-worker.test.mjs`).
- The child-refusal count of the audit is pinned at source level, not run over a real child transcript.
- The doc wording was checked against the ledger reader, not against an Antigravity run.

## Evidence (clone, one suite at a time)

RED (before any production edit): `node --test` of the new file, 6 of 6 failed on missing behaviour, exit 1. GREEN: c73-wiring-follow-ups 6/6; close-quality-readback 26/26; runner-transcript-recovery 25/25; dispatch-briefing 286/286; preflight-hides-the-git-error 8/8; pipeline-start-preflight-enforcement 19 pass, 0 fail.
