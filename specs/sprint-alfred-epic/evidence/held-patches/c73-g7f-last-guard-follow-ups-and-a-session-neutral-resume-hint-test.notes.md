# c73 G7f — session-neutral resume-hint suite, readiness-narrowed PowerShell dev-plan skip, stale consent reference

Applies AFTER the c73-int2 head `9bd18af3c` (the patch is the delta `9bd18af3c..HEAD` of a chain slice and does not apply to a checkout that lacks it). Criterion binding: AC-264 is the closest existing accepted criterion; the PRD and Spec are unchanged.

## What it changes

- `scripts/resume-hint.test.mjs`: the two "without --session-id" cases (C32 F19, C73 S5b) now run the child with `CLAUDE_CODE_SESSION_ID`, `CODEX_SESSION_ID` and `CODEX_THREAD_ID` removed from its environment (`runWithoutAmbientSession`), so the suite no longer goes red (17/19) inside a Claude or Codex session. Result: 19 of 19. Derivation with exactly one id set is already covered by G7e-2 in `c73-guard-follow-ups.test.mjs`, so no second case was added.
- `lib/guard/evaluate.mjs`: the early PowerShell dev-plan skip passes `dependencies` to `sanctionedPowerShellNodeCall`, so it uses the same readiness-narrowed list as the final PowerShell admission.
- `lib/guard/denial-telemetry.mjs`: the comment no longer refers to the never-called `onboardingConsentBlocked()`.
- `lib/guard/c73-guard-follow-ups.test.mjs`: case G7f-2 (15 of 15).

## Why

Follow-ups of G7e and S7c recorded in the C73 wave ledger.

## Not changed

- `onboardingConsentBlocked` (`lib/guard/write-scope.mjs`) is left in place, neither wired nor deleted. History: introduced with the consent marker, it lost its call site in the guard split and had none in the monolith before it (S7c measured this). Consent is enforced elsewhere: an unenrolled folder stands down (governance scope), pinned by `hooks/onboarding-consent-guard.test.mjs` ("marker-only folder stays inactive", "leaves ... fail-open in ungoverned folders"), so wiring it would contradict those cases. Deleting it needs two files outside this slice's scope: `plugins/pipeline-core/scripts/onboarding-consent-mark.test.mjs` (the S7c case slices the function's source text) and `harness/guard-split-map.json` line 375 (lists it under write-scope). Follow-up: delete the function, retarget the S7c text pin, drop the map entry in one slice.

## Not proven

- G7f-2 cannot show the early skip in the verdict: for a not-ready session the final PowerShell admission refuses the wave command either way, so the case pins the call at the source and the unchanged refusal. It was not RED before the edit for that reason.
- The resume-hint change was not run RED against the old test inside a Claude session by a separate run; the 17/19 failure is the one recorded in the briefing.
- No Verify run, no Critic review.
