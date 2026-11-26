# c66 TF3B — the Critic diagnostic is derived from a same-candidate Verify receipt instead of a second suite run (ADR-0122 Decision 3)

Applies AFTER the c66-int patch (it edits files that patch already changed; the patch is the delta `0365fcbc6110643ed87ebb94623e2254299b4dec..HEAD` of the slice clone, so `git apply --check` against a checkout without c66-int fails by design;
against the c66-int result it passes: `apply --check on scratch/agent-out/c66-int: exit 0`). Closest existing accepted criterion: AC-175 (a fresh bounded attempt under its unchanged Spec text); the PRD and the Spec are unchanged.
Successor of C66-TF3, which stopped before any edit (registration and policy digest were inline, no exported finder, `lib/` must not import `scripts/`).

## Why

C66 WP-9 (`c66-wp9-one-verify.notes.md`, section 6) built producer-to-producer reuse of the whole-project suite but not the direction "the diagnostic takes its result from a Verify receipt": the Critic preparation still paid its own suite run.
ADR-0122 Decision 3: the diagnostic may be derived from a Verify receipt of the same commit, tree and exact command; it is then labelled `verify-receipt-derived`, never captured process output; any drift runs the diagnostic suite as before.

## What it adds

- `scripts/verify-evidence-producer.mjs` (the drift rules stay in ONE place)
  - `planVerifyRegistration({ root, mode, base, commit, configuration, file, attempt, reuseProductSuite })`: the registration, selection and suite list that `produceVerifyEvidence` built inline (old lines 526-569), moved byte for byte
    (only `started.commit` became the parameter `commit`, `command` became `configuration.fullCommand`, and the `reuseProductSuite` opt-in became a parameter computed by the caller with the same expression). `produceVerifyEvidence` now calls it.
    The block reaches past the briefed lines 526-550 on purpose: the run's policy digest contains `selectionSha256`, so the finder cannot reproduce the digest without the same selection.
  - `verifyRunPolicyInputs(policyInputs, selection)` (the `{ ...policyInputs, selectionSha256 }` the run hands to the journal; the run calls it) and `verifyRunPolicySha256(policyInputs)`, which restates the one policy line of
    `runVerifyJournal` (`verify-journal.mjs`, outside this write scope). A producer case pins it against the `policySha256` a real run recorded.
  - `findReusableProductReceipt({ root, commit, tree, command })`: builds the registration the close's candidate Verify builds (mode `candidate`, base from the default, `--reuse-product`), reads the prior receipts with the existing `loadVerifyResumeArtifacts`, asks the existing
    `planVerifyResume` and returns `{ receipt, logBytes, receiptSha256 }` only when the plan reuses `configured-verify`, its exit code is 0, the log is untruncated with a matching hash and byte length, the receipt names exactly this commit and tree, HEAD is that commit and tree, and the calibrated
    verify command string equals the diagnostic argv joined by single spaces (no normalisation). Otherwise null; every exception is null; nothing is written (only the existing readers run).
- `scripts/critic-diagnostic-evidence.mjs`: calls the finder before the capture and hands the result to the lib producer as `derivedReceipt`.
- `lib/critic-diagnostic-producer.mjs`: `derivedReceipt` (default null). It is used only when HEAD is the candidate itself and the receipt passes the lib's own re-check (sealed and valid, suite `configured-verify`, exit 0, candidate equal, untruncated, log bytes, length and hash equal, 64-hex digest);
  otherwise the suite is captured exactly as before. The derived log is the receipt's combined log redacted like a capture (`redactText`, `redactResidualHostPaths`, then the `findResidualHostPath` backstop), under the capture's identity lines
  (`head`, `tree`, `dirty: false`), then `assurance: verify-receipt-derived` and `receiptSha256: <64 hex>`, the combined log as the stdout section and an explicit EMPTY stderr section (the receipt keeps one stream; no split is invented). It is written no-clobber.
  The JSON assurance is `verify-receipt-derived`; the JSON key set stays closed (the receipt digest lives in the log header only). The dirty, follower and no-overwrite guards run before the branch, unchanged.
- `lib/critic-diagnostic-evidence.mjs`: `validateCaptureHeader` and `validateCriticDiagnostic` take both labels. The derived header is valid only with `verify-receipt-derived`, the old header only with `captured-process-output-not-host-attested`; a derived log needs exit code 0, a clean tree and the exact candidate (no follower HEAD).
  Exports `CAPTURED_ASSURANCE` and `DERIVED_ASSURANCE`.

## Call shape the finder matches (stated, not guessed)

The only opt-in caller in the product is `scripts/finish-feature.mjs` (`--mode candidate ... --reuse-product`, no `--base`). The finder therefore matches that selection (mode `candidate`, base from the default `HEAD^1`). A receipt from a Verify with another mode or another `--base`
carries another `selectionSha256`, so its policy digest differs and the finder returns null (the suite runs as before): safe, never a false reuse, but also no reuse. If the diagnostic is to reuse a receipt of an explicit `--base` or `critic` Verify, that call shape needs to be named by the coordinator.

Not shown: that a real product sequence leaves a matching receipt BEFORE the diagnostic is produced. The only `--reuse-product` caller also passes `--critic-packet-id`, so it runs at the close, after the Critic preparation. Reuse is proven here against a fixture receipt and the real CLI only.

## Checks (in the slice clone, one suite at a time)

RED before the first production edit: `critic-diagnostic-evidence.test.mjs` 41 of 44 pass, 3 fail (TF3B (a) the suite ran although a receipt was given, (b) a derived log under the captured label was accepted, (d) no redaction proof); `verify-evidence-producer.test.mjs` 67 of 71 pass,
4 fail (TF3B (f) through (i): `planVerifyRegistration`, `verifyRunPolicySha256` and `findReusableProductReceipt` did not exist). Cases (c) and (e) (fallbacks and guards) were already green on the unchanged code, as intended: they pin that the existing behaviour is kept.
Case (f) of the lib file (a derived log never admits an evidence-only follower HEAD, modelled on C30J-J5 (d)) was added after the implementation, because case (b)'s fixture could not discriminate that clause. Case (f) of the producer file is a post-extraction pin, not a characterization run on the original code.
GREEN after: `critic-diagnostic-evidence.test.mjs` 45 of 45, `verify-evidence-producer.test.mjs` 71 of 71, `critic-dispatch-preflight.test.mjs` 137 of 137. The check file and the rest are listed in the completion report.

## Not changed / not proven

- `lib/verify-resume.mjs`, `scripts/verify-journal.mjs` and `scripts/verify-journal-cli-support.mjs` are untouched (read only): the policy line of `runVerifyJournal` is restated in `verifyRunPolicySha256`; a change to that line must change both (the pinned producer case (f) goes red if they diverge).
- The registration byte-identity is proven by the 67 existing producer cases staying green and by case (f), which recomputes the registrations and the policy digest of a real run from the helpers and compares them with that run's recorded `manifest.json` and `verifyRun.policySha256`. The registration of the
  two always-rechecked suites carries the per-call attempt token and is compared by id only. No characterization run on the original code was made (the helpers did not exist there).
- No consumer of the `assurance` label other than the two lib files was found; no other reader of the log header exists except `enforcement-conformance-cli.mjs`, which parses its own separate capture format. Whether a Critic or a registrar should display or weigh the derived label differently is not decided here.
- No end-to-end run of a close, a registration or a Critic dispatch with a derived diagnostic; the case (i) runs the real CLI against a real Verify receipt. The full Verify was not made.
- The finder looks for the newest private run directory that holds a matching receipt (the existing `loadVerifyResumeArtifacts` choice); it does not search for an older passing receipt behind a newer failing one.
