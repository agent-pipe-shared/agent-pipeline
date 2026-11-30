# c73-fa — the last reds of the C73 integration are green

Chain slice: the patch is the delta on the c73-int2 head (`1b9598cca`) and does NOT apply to the plain checkout. Apply c73-int2 head `1b9598cca` first, then this patch (`save-patch` printed `apply --check on scratch/agent-out/c73-int2: exit 0`; an exit 1 against the real repository is expected). Commit hashes differ between applications, so commits are cited by subject.
Criterion binding: AC-264 is the closest existing accepted criterion (fresh bounded attempt under its unchanged Spec text); the PRD and the Spec are unchanged.

## What

1. `happy-path.md` 33012 B to 32720 B (budget 32768 B in `lib/pins/greenfield-machine-output-and-skill-budget.test.mjs`, unchanged). Wording tightened only (a duplicated "Codex runs no PreToolUse hook" clause in the runner table that step 3 already states, a few parentheticals and filler words); no rule, command or route removed. A first, wider trim of the "see it work yourself" paragraph broke `happy-path-guide-names-only-existing-scripts.test.mjs` and was reverted there; the savings came from elsewhere. Budget pin 15/15, happy-path names pin 6/6, three-runner happy-path pin 39 pass + 1 skip.
2. `nongit-retirement-reader-calls-inaccessible-controller-helper.test.mjs`: the governance-scope callback pin follows the code, 25 to 29 (RC14C001..029). `harness/config/verify-case-completion-augmentations.v1.json` row `governance-scope-tests` lists RC14C026..029 (grown in place; `previousPolicySha256` unchanged, as the augmentation route requires). `verify-case-completion.v1.json` carries descriptors only, no ids, so it needed no edit. Pin 9/9.
3. `lib/guard/write-scope.mjs`: `onboardingConsentBlocked` (never called) deleted, plus the two imports only it used (`ONBOARDING_CONSENT_MARK_SCRIPT`, `verdict`). `onboarding-consent-mark.test.mjs` S7c case retargeted: it now asserts the function and the `GUARD-ONBOARDING-CONSENT-REQUIRED` text are gone from the lifecycle guard and keeps the reachable-behaviour half unchanged. `harness/guard-split-map.json` entry dropped. `onboarding-consent-mark.test.mjs` 27/27, `guard-split-map.test.mjs` 26/26, `guard-split-contract.test.mjs` 6/6.
4. `docs/enforcement.md` regenerated with `generate-enforcement-doc.mjs --write` (not hand-edited).
5. `bootstrap-should-refresh-hooks-when-the-plugin-updated.test.mjs`, case "P7 keep: a soft status caused by a FAILED self-application attestation": cause measured in code, not guessed. `evaluateSelfApplicationAttestation` runs only when `<pluginRoot>/../../.git` exists (`pluginRootHasSelfApplicationGit`, documented in the module); an installed marketplace copy has no `.git`, the attestation is skipped by design, the case's injected rejected observation is never consulted, and a plain version mismatch correctly offers the refresh. The preflight judges the installed shape correctly, so no preflight change (`pipeline-start-preflight.mjs` untouched). The case is gated with `sourceCheckoutGate(repoRoot, [".git"])`. Suite 27/27 in the clone.

## Not changed

- `onboardingConsentMarkerPath` (write-scope.mjs, and its split-map entry) is now unused too; the briefing named only `onboardingConsentBlocked`, so it stays. Candidate for a later pass.
- The two RED-mutant cases that also use the rejected observation still pass in an installed copy (they assert the mutant's refresh offer).
- Suites are not registered in `verify-suites.json` here (a later slice does that).

## Not proven

- The installed-copy outcome of item 5 was reasoned from the code path and the documented gitless rule; no run inside an installed plugin copy was made here.
- The full Verify and the wider happy-path-reading suites (runner-capabilities, generate-runbook, dispatch-briefing and others) were not re-run; the Coordinator's Verify covers them. Critic review and PO acceptance are pending.
