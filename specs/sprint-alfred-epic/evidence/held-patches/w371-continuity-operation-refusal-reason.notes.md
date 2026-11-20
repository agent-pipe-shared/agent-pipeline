# w371 - a typed reason for the continuity live operation refusal (candidate 33, greenfield blocker slice C33-GFS1, analysis section D row S1)

Criterion binding: AC-108 is the closest existing accepted criterion; the PRD and the Spec are unchanged.

## What

`plugins/pipeline-core/lib/onboarding-continuity.mjs`, function `continuitySharedStatePrivateOperation` (called from
`continuityObserveSharedStateWrite` and `continuityObserveCompanionStateWrite`). It refused with `SDC-AUTHORITY-UNAVAILABLE`
"continuity live operation unavailable or ambiguous" whenever the number of matching live operations was not one, and the
refusal did not say which of three cases happened. The SAME refusal now carries a typed `reason` (the `KickoffError.reason`
option the module already uses, as for `continuityAdvanceRefusalReason`):

`continuity live operation unavailable or ambiguous: <discriminant>; candidates=<n> matches=<m>`

with `<discriminant>` one of:

- `no-candidate-operation` - no operation passed the pre-filter (candidates=0).
- `observed-operation-differs-in:<field>` - at least one candidate was observed and none matched; `<field>` is the first of
  `association`, `kinds`, `phase`, `bindingSha256`, `sourceFacts` that differs on the FIRST candidate (`shape` if all five are
  equal and the objects still differ, which `observeOperation` cannot produce today). The field NAME only: never a digest, a path
  or a value.
- `more-than-one-match` - matches greater than one.

"Candidates" are the operations that passed the pre-filter (the operation exists, belongs to this port's data, is not
`terminal-observed`, and its handle maps back to it) and were observed. "Matches" is how many of those observations equal the
member's facts.

Mechanics (all in `onboarding-continuity.mjs`):

1. New exported pure function `continuityOperationRefusalReason(expected, observations, matched)` (following the precedent of
   `continuityAdvanceRefusalReason` / `continuityStateEntryRefusalReason`, exported so the discriminants are exercised without
   a live registry).
2. `continuitySharedStatePrivateOperation`: the member facts are built once as `expected`, the same `filter` runs in the same
   order with exactly the same `observeOperation` calls, and each observation is pushed to a local array in that pass (no
   re-observation). The matching rule (`continuityAuthorityEqual(observed, expected)`), the code and the message are unchanged.
   The reason is built on the failure path only.

The reason text STARTS with the old message text on purpose: `describeStateAuthorityRefusal`
(`scripts/pipeline-state.mjs`) prints `error.reason` (first 240 characters) INSTEAD of the untyped message once a reason is a
string, so without the prefix the printed line would no longer contain "continuity live operation unavailable or ambiguous".
With the prefix the whole reason is about 130 characters at most, so the printed line stays inside 240.

## Why

`specs/sprint-alfred-epic/plans/c33/greenfield-blockers-analysis-2026-11-20.md` section B/D: on the Windows greenfield run,
`continuity-owner-route.mjs run ... -- continuity-result-bootstrap-plan` always failed with this refusal after about 64 s and
the code could not say whether (a) no live operation existed in the process, (b) one existed but observed facts differed, or
(c) several matched. S1 alone does not remove a stop; it makes the next one diagnosable on the Windows host.

## Readers of the message text (checked)

`rg "unavailable or ambiguous"` over `plugins`, `harness`, `scripts`: the only other hits are unrelated messages in
`hooks/guard-push.mjs` and `harness/scripts/check-product-capability-inventory.mjs`. No test and no non-test code compares this
message text. Among the readers of `error.reason` found in `scripts/pipeline-state.mjs` (`describeStateAuthorityRefusal`),
`lib/session-authority-registry.mjs` and `scripts/continuity-owner-route.mjs` (searched, not every file of the plugin), the
branches test exact other reasons (`companion-owning-lifecycle-context-required`, `WIN-AUTH-OPEN`,
`state-push-source-requester`) or a `:namespace-drift` suffix; the new reason matches none of them.

Reason survival: on the shared-write route the existing case in `scripts/pipeline-state-revocation.test.mjs` (the refusal of an
advancing entry, `continuityAdvanceRefusalReason`) shows a `KickoffError.reason` raised from the same
`continuityObserveSharedStateWrite` printed after the code. For the companion route (the call at
`continuityObserveCompanionStateWrite`, the one of the Windows report) the survival is NOT traced here.
`ownerRouteRequesterRefusal` in `continuity-owner-route.mjs` handles the requester-creation refusal, not this one, so it is not
evidence for this refusal.

Risk (diagnostic text): once a reason is a string, `describeStateAuthorityRefusal` no longer prints the
`cause: untyped KickoffError: <message>; at <frames>` part for this refusal (the stack frames are gone from the printed line).
The reason carries the message text and the typed discriminant instead.

## Coordinator step the new cases need

The suite declares three more case ids (OBC331 to OBC333). The verify case-completion augmentation rows
(`harness/config/verify-case-completion-augmentations.v1.json`, row `onboarding-continuity-tests`, ids OBC001 to OBC330) are a
derived file outside this slice's scope and were not changed; `scripts/refresh-derived-files.mjs` (step
`case-completion-augmentations`) extends them.

## Tests

`plugins/pipeline-core/lib/onboarding-continuity.test.mjs`: three cases added (OBC331, OBC332, OBC333), one per discriminant,
on `continuityOperationRefusalReason` (no candidate; differs, with every one of the five fields, the first-field rule, the
first-candidate rule, no digest or value in the text and a length bound; more than one match). The corpus count assertion
`assert.equal(cases.length, 330, ...)` is restated to 333: QG-04 restatement, it pins exactly the number of cases added here.
Test-first: the three cases were RED against the original code before any production edit (`TypeError ...
continuityOperationRefusalReason is not a function`, 3 fail / 330 pass), GREEN after (333 / 333, exit 0).

## Protected / kernel path

`onboarding-continuity.mjs` is a kernel-listed, guard-owned source file: the PO applies the patch as the human operator. The
patch adds no new first-party import and no new file, so it adds no kernel-closure entry.

## Not changed

No error code, no message text, no matching rule; no new status, writer, schema, mirrored copy or refusal; no export removed or
renamed (one export added); `continuitySharedStatePrivateOperation` itself stays unexported; no part file other than
`onboarding-continuity.mjs` and the test; no architecture, project, harness, kernel-list or threat-model file;
`architecture/boundary-policy.json` (read only) records `over-line-bound` exceptions for both files (12365 and 5351 lines); the
module has about 10,120 lines and the test file about 5,820, the test file was already above its recorded bound before this change
(boundary check not run here).

## Not proven / open

- The call site inside `continuitySharedStatePrivateOperation` (the real refusal built from live operations) is not driven by a
  case: its operations are minted by a module-private WeakMap and cannot be fabricated outside the module; the three cases drive
  the helper the refusal is built from. No Windows measurement was made.
- Suites run in the clone (one at a time, `scratch/agent-out/test-in.mjs`): `lib/onboarding-continuity.test.mjs` 333/333;
  `scripts/pipeline-state-revocation.test.mjs` 13/13; `scripts/pipeline-state-result-bootstrap.test.mjs` 39/39 (exit 0).
  `lib/guard-maintenance-window-kernel-closure.test.mjs` with `node --test`: GMWKC01 reports the 8 base violations (all in other
  files: `native-goldfish-host-state.mjs`, `po-human-approval.mjs`, `push-prepare.mjs`, `toolchain-preflight.mjs`,
  `routine-repair.mjs`, `semgrep.mjs`), unchanged by this patch; the other ten cases pass.
- Not run: every other importer of `onboarding-continuity.mjs` (for example `scripts/session-cleanup-binding.test.mjs`,
  `lib/session-cleanup-recovery.test.mjs`, `lib/continuity-state.test.mjs`, `scripts/close-path-e2e.test.mjs`,
  `scripts/pipeline-state.test.mjs`); the Coordinator runs the full set.
- Verify, Critic review and PO acceptance are not run.
