# c66-wp9 — one candidate Verify per close, pre-Critic evidence reused when identical (C66 WP-9)

Applies AFTER the held patch c66b (this patch is the delta `1de2dc0d7..HEAD` of the clone slice that started at the applied chain plus c66b, because both edit `finish-feature.mjs`). It does not apply to a checkout without c66b:
the check file therefore does not run `git apply`; the clone slice verified `apply --check` against a tree with c66b applied (exit 0).
Source binding: AC-175 is the closest existing accepted criterion (fresh bounded attempt under its unchanged Spec text); the PRD and the Spec are unchanged. PO decision 1 of 2026-11-25 (reuse when identical, never when anything changed) is the authority.

## Step 0 (before any code change)

Two producer runs on one unchanged fixture candidate, second run's `resume-plan.json` read per suite (case "C66 WP-9 step 0", green on the original code):

- `configured-verify` (the whole-project suite): `declared-input-drift`. Its arguments carried the per-call random `attempt` token and `suite-arguments` is part of the receipt identity, so the receipt never matched.
- `baseline-manifest` and `baseline-security`: `declared-input-drift` as well, by design (the same token; they must always be rechecked).
- `baseline-calibration`, `baseline-repository`, `baseline-verify-contract`, `baseline-architecture`: no reason, reused.
- Second cause, read from `lib/verify-resume.mjs` (the dependency pass), not observed on its own: `configured-verify` depends on every standard suite including manifest and security, so even without the token it would read `dependency-invalidated`.
  Both causes are removed by the same opt-in; with it the second run's plan carries no reason for `configured-verify`.

## What changed

- `verify-evidence-producer.mjs`: new option and CLI flag `--reuse-product` (`reuseProduct`). Only with it (and not in `release` mode, and not with `--no-reuse`) the whole-project suite gets a stable identity: its arguments bind the sha256 of the exact verify command instead of the per-call token,
  and it waits only for the baseline suites that can be reused. Manifest and security stay always-rechecked. Without the flag nothing changes (the existing case "real product assertions stay fresh" is untouched and green). Lines ~38, 107-112, 437-441, 544-551, 720, 730.
- `finish-feature.mjs` (one-shot close): the candidate Verify evidence an earlier call of the same close left uncommitted is read before the leftover rollback and written back after it only when ALL of these hold: the rollback ran (the tree held only the close's own outputs), the evidence is a passing
  `pipeline.verify-evidence.v0`, its candidate is the current HEAD commit and tree, the newest private Critic/Verify receipt of the packet exists and `readCriticVerifyLifecycle` (identity, Critic packet, evidence digest) accepts these exact bytes for this candidate, and it names this packet.
  Anything else runs the producer exactly as before (now with `--reuse-product`) and names the reason: `no-earlier-verify-evidence`, `tree-not-rolled-back`, `earlier-verify-unreadable`, `earlier-verify-not-passing`, `candidate-changed`, `private-receipt-missing`, `private-receipt-mismatch`.
  The file in the work tree is never the anchor, a failed Verify is never reused, and a decline returns before this point (outputs discarded, nothing put back). The two acceptance stops carry `verify: {reused, reason}` and one sentence in their repair text
  ("The candidate Verify of the earlier call was reused ..." / "The candidate Verify ran again: <reason>"); stage `verify-candidate-reused` appears in `stages`. The stop text no longer promises a second run: it says what the rerun keeps.
  Net effect: first stop, started-note rerun (S7 B: it rewrites the request and stops) and proof rerun of one candidate run the Verify once. Changed regions: import (line 18), a constant after line 34, a read before the rollback (~545), the Verify block (~645-680), the lifecycle lookup (~703, now one helper), the two stop texts (~721-727). None of lines 182, 861-875 or 941 of the original file.
- Tests (existing registered files only): 4 new cases in `finish-feature.test.mjs` (three calls run the producer once; chat mode keeps it for the answer and a new commit verifies again; receipt refusal, failed earlier Verify and foreign dirty path never keep it; decline discards and the producer argv carries `--reuse-product`),
  4 in `verify-evidence-producer.test.mjs` (step 0 pin; opted-in second run reuses the product suite and rechecks manifest and security; a changed tree, a changed command, a plain call, `--no-reuse` and a red product suite never reuse; CLI help names the flag).
  One existing case restated in place (QG-04): the exact chat stop text in "C33-ACC-S1 ..." now carries the briefed S7 correction; every other character of the expected text is unchanged.

## RED then GREEN

RED against the original code (before the first production edit), clone output: finish-feature `C66 WP-9` 4 of 4 failed (`actual: 2, expected: 1` producer calls; `--reuse-product` absent from argv); producer `C66 WP-9` 2 of 4 failed (`the product suite was reused: baseline-calibration,baseline-repository,baseline-verify-contract,baseline-architecture`; help lacks the flag).
GREEN after: finish-feature 143 of 143, verify-evidence-producer 67 of 67, critic-diagnostic-evidence 39 of 39 (unchanged file). Real end-to-end: `close-path-e2e.test.mjs` case "C22 CGF-04" (real producer, real lifecycle receipt, real reader) 1 of 1; a temporary probe showed call 1 ran the Verify and calls 2 and 3 reused it (probe removed).

Cases changed after the implementation (each tied to the criterion, none weakened): (1) producer "never crosses ... a red product suite": it first set `.git/fail-product` (state OUTSIDE the committed tree) and expected a rerun to fail; under the opt-in an identical tree is by design reused (PO decision 1), so the case now makes the suite red through a committed command change and asserts it fails twice on the same candidate (a red suite is never a pass).
(2) finish-feature foreign-path case asserted `stages` on a stop result, which has none (a test bug); it now asserts `verify.reason` `tree-not-rolled-back`. `finish-feature.mjs` ended at 999 lines (bound 1000) after condensing the new block.

## Not changed

- Push-side Verify (ADR-0090) and release mode: untouched; release never takes the opt-in. `--no-reuse` still wins.
- The three `critic-diagnostic-*` files in the write scope are unchanged: the diagnostic evidence is produced by `lib/critic-diagnostic-producer.mjs` and admitted by `critic-course-admission.mjs`, both outside the scope. S6 change B in the direction "the diagnostic takes its result from a Verify receipt" is therefore NOT built (needs `lib/critic-diagnostic-producer.mjs`: a branch that builds the capture log from a same-candidate, same-command `configured-verify` receipt, plus a header form in `validateCaptureHeader` of `lib/critic-diagnostic-evidence.mjs` and a decision on the assurance label, because the log would no longer be a captured process output). What IS built is producer-to-producer reuse between `--reuse-product` calls (the close's candidate Verify and any other opted-in call); nothing reuses a diagnostic run's receipt, and the Critic preparation still pays its own suite run.
- The Verify evidence schema is unchanged (no field added); the push gate reads the same evidence.
- `skills/close-feature/references/close-feature-detail.md` still says "every close runs the Verify twice"; outside the scope, needs one sentence corrected.

## Not proven

- Reuse of the whole-project suite trusts the receipt identity (suite file, arguments incl. the command digest, committed tree, environment contract, policy): a product suite that depends on state outside the committed tree (a database, the network, the clock, an untracked file) is reused on an identical tree. That is the accepted risk of PO decision 1; `--no-reuse` and `release` still run everything.
- No full Verify run, no Critic round, no PO acceptance; the Windows paths of the close were not run.
