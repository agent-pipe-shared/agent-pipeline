# c75-o2 — signing cards show their validity, and the forensics, ledger, diagnostic and author-identity texts match the code (candidate 75, R-4 follow-up, C and J text follow-ups)

Applies on the C75 build clone tip (candidate 74 plus the C75 chain and packages A to L2, base `16ecb5ee3`). Two commits in the clone, one patch. Criterion binding: AC-264 is the closest existing accepted criterion (fresh bounded attempt under its unchanged Spec text); the PRD and the Spec are unchanged.

## What it changes

- **R-4, validity on the signing card.** `awaitSignatureFields` (C75 D) prints a validity line only when it is given `expiresAt`. Three callers already know the real expiry and now pass it: `scripts/push-prepare.mjs` (the `expiresAt` it already puts into the authorize command), `lib/verify-replacement.mjs` (the `expiresAt` of the printed `signatureCommand`), `lib/human-guard-override-c34-6-core.mjs` (`planned.expiresAt`, the window its own `windowNotice` names). Nothing is computed or lengthened.
- **C text follow-ups.** `skills/pipeline-start/references/transcript-forensics.md` (the runner sentence and the audit paragraph: Antigravity listed from the brain with its three typed answers, Codex `main`/child roles, `antigravity-child-sessions-not-recorded`); `scripts/usage-ledger.mjs` header comment (the Antigravity model is the one the steps record; `--model`/route only without one; `MODEL-DRIFT` is a warning); `lib/controlled-method-dispatch-observation.mjs` line 64 gets a comment saying what `fullVerify: not-run` means (the full Verify was not run, only the targeted check, and no result is claimed).
- **J text follow-up.** `collectAuthorIdentityAction` lives in `lib/project-onboarding-v3-c34-5.mjs`; its guidance now says the author is proposed from the local, then global, git configuration, used only after the PO confirms it, and written only then (never a value the PO did not type or confirm).

## Checks (clone, `--private-tmp --private-home`, one suite at a time)

- RED first (assertion failure on missing behaviour): `scripts/push-prepare.test.mjs`, case `G20-30 pushPrepareReport ...` (116 tests, 1 failed: `poNow` carries no validity line). The assertions added to `human-guard-override.test.mjs` (case with `proofDirectory`) and `critical-action-signature-round-trip.test.mjs` (ADR-0100 consumer leg) were written in the same step but were first run after the production edit (green); their RED run was not made.
- GREEN: `push-prepare.test.mjs` 116/116; `human-guard-override.test.mjs` 203 tests, 202 pass, 0 fail, 1 skipped (pre-existing skip); `critical-action-signature-round-trip.test.mjs` 50/50; `usage-ledger.test.mjs` 66/66; `held-git-author.test.mjs` 6/6. The check file runs 3/3 against the real checkout.
- New case ids: none (assertions added to three existing cases). Case-completion rows are unaffected.

## Not changed / not proven

- **Callers without a real expiry stay without the line (named, never invented):** `finish-feature-support.mjs` `closeSignatureWait` (called from `finish-feature.mjs`, not mine): the SBOM-override and the non-merged acceptance requests carry no signing expiry; the merged acceptance request's `action.expiresAt` bounds the PUSH only (the acceptance stands after it), so presenting it as "can be signed until" would be wrong. `lib/project-onboarding-v3-c34-4.mjs` (PRD acknowledgement): the bootstrap acknowledgement request carries no expiry. The `pipeline-state-c34-*` callers belong to another package. No file of this scope changed for these.
- **`fullVerify: not-run` wording.** `controlled-method-dispatch-observation.mjs` only CHECKS the value (`fail('CMO-DIAGNOSTIC')`, the message is the code); the structured record is produced by `lib/critic-diagnostic-producer.mjs` line 212 (`{ status: "not-run", evidence: null }`) and validated with exact keys in `lib/critic-diagnostic-evidence.mjs` and the packet readers. A reader-facing sentence (what was not run, why) would need a new field or message there; those files are outside this write scope, so only the explaining comment was added.
- No test pins the new author-identity guidance text; it is not asserted. No pin asserted the old texts (searched), so none was restated.
- `critical-action-signature-round-trip.test.mjs` is not in the briefed test list for the verify-replacement route (it is the only test of that route); the patch-scope check allows it for that reason.
- Not run: full Verify, Critic round, PO acceptance.
