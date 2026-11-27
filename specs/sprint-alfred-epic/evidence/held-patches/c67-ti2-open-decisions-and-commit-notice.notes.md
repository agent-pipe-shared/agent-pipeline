# c67 TI2 — the proof-wait summary lists the other open PO decisions; register --commit gives the running-Goldfish notice (candidate 67, toil T10 and T1)

Follow-up of c66-ti-register-commit-and-proof-summary (section "Not changed / not proven"). Criterion binding: AC-175 is the closest existing accepted criterion (a fresh bounded attempt under its unchanged Spec text); the PRD and the Spec are unchanged.

**Apply order.** The patch is the delta `b9cc4e73c58577d68a83480ec43719e1bdb04869..HEAD` of the slice clone, whose base is the applied chain plus the held patch c67-ts2-signing-command-ends-the-turn (same file `lib/signed-proof-wait.mjs`). It applies to the real checkout only AFTER c67-ts2 (and c66-ti before it); against the unmodified repository `git apply --check` fails. It was checked (exit 0) against the clone `scratch/agent-out/c67-ts`. The delivery check in this folder therefore does not run `git apply`.

## What it changes

- **T10: `readOpenDecisionsForPo(root)`** (`lib/signed-proof-wait.mjs`). One read-only reader over `readState` (no lock, no write, never throws, at most 5 entries). It lists a pending push challenge (`pendingPushChallenge`: code, remote, destination, `expiresAt`) and a presented design approval request (`planPresentation.designApprovalRequestPath`) whose `planApproval.designApprovalBinding` is not bound yet. A State that is absent, malformed or not an object gives null. `describeOpenForPo` takes an optional `others` list: with entries the summary says "also open in the State: ..." with each time in local time first (zone, then UTC and the stored ISO value) and `otherPendingRead: true`; with none (or null) it is today's sentence and `otherPendingRead: false`. `waitForSignedProof` calls the reader once per wait and takes an optional `timeZone` (for tests). `proof-wait.mjs`: header comment only.
- **T1: scope notice for `--commit`.** `commit-pipeline-owned.mjs` exports `runningGoldfishScopeNotices({ root, paths })`, built on the same `runningGoldfishCommitNotice` it already calls (lib/running-goldfish-scope.mjs, imported, not copied). `commitStagedPaths` (`register-feature-package.mjs`) calls it after the empty-commit check and before `git commit`, prints each notice to stderr (injectable `notify`), adds `runningGoldfish: [...]` to the result when there are notices, and never blocks: a would-be block is printed as `NOTICE, the commit proceeds: ...`.

## Tests

Written before the production edit. RED in the clone: `register-feature-package-readback.test.mjs --test-name-pattern=C67TI2`: `C67TI2-5` failed (`actual: 0, expected: 1` notices), `C67TI2-6` passed trivially (no notice, no field); `exit 1`. The `po-human-approval.test.mjs` cases `C67TI2-1..4` import `readOpenDecisionsForPo`, which did not exist, so that suite could not load; they were not run RED separately.

GREEN (clone HEAD `f9c3cc4ef` and later): `C67TI2` filter, readback suite 2/2 and `po-human-approval.test.mjs` 4/4. Cases: `C67TI2-1` no other pending decision (State absent, or without both fields): today's text, false; `C67TI2-2` push challenge and design request both listed, local time first, true, State bytes unchanged and no extra file; `C67TI2-3` a design request with a bound approval is not listed, two entries, at most 5; `C67TI2-4` malformed, non-object, invalid-challenge State: today's text, wait not refused; `C67TI2-5` a running Goldfish with an overlapping scope: notice printed, commit still made; outside the scope: warning only, commit made; `C67TI2-6` no running Goldfish: no notice and no field. Full-suite counts: see the delivery report.

## Not changed / not proven

- A design approval request records no expiry in the State, so it is listed as "presented <time>" (or "no expiry recorded" when `presentedAt` is unusable), not with an expiry. Whether the request file itself carries one was not opened.
- Only these two decision kinds are read; other pending signing cards (critical-action requests, guard-override requests) are not in the State and are still not listed. The wait does not check whether the request's signature file already exists.
- The reader uses `readState` (reads the State file, no lock). It does not use the authority-core image check, which verifies physical-image consistency and is not a read-only observer for a wait.
- The notice goes to stderr; the stdout JSON line is unchanged except for the optional `runningGoldfish` field. The CLI path through a registered State was not run; the notice is tested through `commitStagedPaths` on a real temporary Git repository with a fake pending host-commit state.
- `afterSigning` (TS2) is untouched. The full Verify and the architecture-boundary suite were not run (Coordinator owner).
