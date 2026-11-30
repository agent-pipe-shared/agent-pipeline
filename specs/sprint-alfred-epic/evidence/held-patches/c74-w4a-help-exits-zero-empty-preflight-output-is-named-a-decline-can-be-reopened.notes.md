# c74 W4a — `repository-mode-promote --help` exits 0, a decline carries its re-open route (two follow-ups named)

Applies AFTER the candidate-73b integration head (`169f326e5`): the patch is the delta on top of it and edits files that head already changed. Order: apply the c73b chain first, then this patch.
The criterion binding is AC-264, the closest existing accepted criterion; the PRD and the Spec are unchanged.

## What it adds

- `repository-mode-promote.mjs`: `--help` (or `-h`) alone prints the usage JSON (`RMP-USAGE`) and exits 0. Every other bad argument list (none, unknown flag, `--help` mixed with flags, a missing root) still prints the same usage and exits 2.
- `onboarding-consent-mark.mjs`: the decline record (`record --answer no --quote ...`, also the `alreadyRecorded` repeat) prints a `reopen` object next to the stored record (never stored in it): `when` (only the user's own later request), `startAction`
  (the ordinary `onboarding-init.mjs --root <root>`; for a declined folder without enrollment history the governance scope already re-enrolls through the onboarding activation), the consent question again (`consentQuestion`, both languages, the same text the preflight relays)
  and the same yes command (`consentRecordAction`, admitted by the guard's sanctioned-args check). It widens nothing the consent covers.
- `references/onboarding-recovery.md`: one sentence names the re-open route and says the agent never offers or repeats it.
- Cases in `lib/c73-wiring-follow-ups.test.mjs`: `C74-W4A-RMP-HELP`, `C74-W4A-REOPEN` (route in the decline output, the question equals `onboardingConsentQuestion`, the carried yes command is guard-admitted and records a yes in the declined folder; repeat decline prints it too), and the reference sentence.

## Measured, not changed (follow-ups)

- Empty preflight output (`scratch/c72b/findings.md` line 25): no caller in the plugin parses the preflight's stdout (`rg` over `scripts/`, `lib/`, `hooks/`: they import its functions or only mention its name; the `JSON.parse` calls near it read other files). The failure was the Codex agent's own reading of an empty stdout after about 15 s. The fix is on the producer side (JSON first or a progress line), i.e. `lib/pipeline-start-preflight-observe-core.mjs` / `scripts/pipeline-start-preflight.mjs`, which another slice owns. Follow-up for that slice.
- C9 (more than 100 `require_escalated` calls in one Codex run): `onboarding-recovery.md` already tells Codex to ask for ONE covered-actions grant for the host-owned Pipeline scripts. In `codex-native-dispatch-prepare.mjs` the happy path needs, per dispatch: the prepare call (1 escalation) and the `hostCommitWaitCommand` (1), plus the child's captures (the briefing's Codex line escalates every `capture-evidence` call: RED, each targeted check, the line-count check), so about 4-8 per dispatch. Neither prepare nor the wait command is a step the recorded onboarding consent covers (`ONBOARDING_CONSENT_COVERED_STEPS`), so printing a pre-escalated form for them in `nextAction` would widen what a consent covers: a design decision, not done.
- The re-open end state is not proven: after `startAction` a declined, never-enrolled folder is re-enrolled by the existing onboarding activation (`recordOnboardingEnrollment`), but a folder that carries enrollment history needs the retirement route; this patch does not test either end to end.

## Checks

- `c73-wiring-follow-ups.test.mjs`: 13 of 13 (RED before the change: three new cases failed on the missing behaviour). `onboarding-consent-mark.test.mjs` 27 of 27, `repository-mode-promote.test.mjs` 20 of 20, `pipeline-start-v3.test.mjs` 9 of 9, `bootstrap-payload-budget.test.mjs` 10 of 10, `start-skill-fits-the-reattach-window.test.mjs` 3 of 3.
- No case-completion augmentation row exists for these suites, so `verify-case-completion-augmentations.v1.json` is unchanged. The full Verify was not run.
