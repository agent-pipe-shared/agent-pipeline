# c76 FU2 — the Goldfish stop notice names the host-commit drift cause and the sibling

Applies on the C75 head plus the C76 intake commits (base `ab6401ed8`), independent of the other C76 slices. Source: C75 AM follow-up ("print drift.cause and the sibling in that notice").
Criterion binding: AC-264 is the closest existing accepted criterion (fresh bounded attempt under its unchanged Spec text); the PRD and the Spec are unchanged.

## What it adds

- `describeDrift` (hooks/native-goldfish-host.mjs), appended by `stopFailureNotice` after the lock and detail sentences and before the "other unresolved records" sentence. The drift record of the stop failure is read through the existing `sanitizeHostCommitDrift` (lib/agy-host-commit-admission.mjs). A valid record adds one bounded sentence: `Host commit drift: cause <class>[, sibling dispatch <id>], attempts <n>.`
- With a sibling it adds the recover plan's `causeAdvice` wording: wait for the stop of that sibling and rerun `wait-host-commit` (the printed command from `hostCommitWaitCommand` for that sibling, the placeholder form when no root is known) before recovering.
- No drift record, or one the sanitizer refuses, adds nothing; every existing notice text is unchanged. No path of the record is printed. No new import beyond the first-party module the hook's own finalizer already loads (already in the kernel closure through `running-goldfish-scope.mjs`).

## Cases (new, in an existing registered suite)

- `lib/native-goldfish-host-finalizer.test.mjs`: `NGHF84` (index-locked with 3 attempts; index-staged-foreign naming a sibling with the wait advice and no path; unknown with no sibling and no advice; no drift record and four malformed records leave the notice byte-identical). The case-completion row needs the coordinator's refresh after integration (1 new case name).

## Not changed / not proven

- The stop's control flow, the recovery, the record format and `goldfish-host-commit-recover.mjs` (its `causeLine` keeps the longer form with paths and HEAD pair).
- Not proven on a live host. The Full Verify was not run; integrated review and PO acceptance stay with the coordinator.
