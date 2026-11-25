# C66 M1 — guidance messages: readiness CLI, stale handover on re-ground, onboarding repair, status line

Applies AFTER the held patch c66b: it is a delta on the chain state that already includes c66b (it edits the same files), so it does not apply to the repository until c66b is applied. Criterion binding: AC-175 is the closest existing accepted criterion; the PRD and the Spec are unchanged.

## What it adds

- F26a: the Codex readiness route in `scripts/design-course-coordinator.mjs` and `agents/readiness-reviewer.md` names the real CLI `scripts/codex-design-readiness-bootstrap.mjs` instead of the library `codex-design-readiness-host.mjs`. The coordinator line sits behind the retired early return, so its test is a source pin.
- F31: `hooks/post-compact-reground.mjs` adds one line (English or German) naming `pipeline-state.mjs update-public-handover` when the public handover duty (the one `inspect` reports) is not `current` and a docs/state.md excerpt is quoted. Read-only, wrapped in try/catch; the hook never writes the handover.
- F37a: `lib/onboarding-continuity-c34-7.mjs` — the profile precondition names `project-onboarding-v3.mjs intake-consent-apply --root <project-dir> --granted --profile <epic|feature|mini> --activate`; the staging PRD and specification preconditions name `intake-generate-apply` (consent does not repair a missing PRD; coordinator accepted this).
- F33 (PO decision 2026-11-25): `skills/pipeline-start/SKILL.md`, section "Gate authority and autonomous continuation", gains one sentence: after each Goldfish return and each Critic round, print one non-blocking status line (feature, phase, next step); it is not a checkpoint and waits for nothing. The "never add a chat or human checkpoint" sentence stays.

## Tests

New cases, each RED before the production edit: `design-course-coordinator.test.mjs` K19002 (count pin 1 to 2), `post-compact-reground.test.mjs` PCR010, `pipeline-start-v3.test.mjs` PSV09, `onboarding-continuity.test.mjs` final case (count pin 333 to 334).
RED (original code): K19002 failed (1 of 2 pass), PCR010 failed (39 of 40 pass), PSV09 failed (8 of 9 pass).
GREEN (final): coordinator 2 of 2, hook 40 of 40, pipeline-start-v3 9 of 9 (includes the 24 KiB skill budget case PSV08); onboarding-continuity 334 of 334. The onboarding RED run was not observed (its first run exited 0 before the lib edit and was not investigated).

## Not changed / not proven

- F37b (Antigravity approve-plan refusal) is a later package. The `transactionState generated` message is unchanged.
- F37a is a source pin: a generated checkpoint without a profile is hard to build in the fixture, so the message text is pinned, not driven.
- The hook line only appears when an excerpt is quoted; a missing docs/state.md adds nothing.
- No full Verify; the new cases live in already registered test files.
