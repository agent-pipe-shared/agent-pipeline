# c72b-x2 — a closed feature's residual acceptance binds its own feature and its consumption time (C72b)

Order: applies AFTER `c72b-f1-a-sibling-host-commit-with-its-red-evidence-is-not-foreign` (the patch is the delta on the repository state plus F1, because both edit neighbouring files of the same chain); it does not apply to a checkout that lacks F1. Criterion binding: AC-264 is the closest existing accepted criterion; the PRD and the Spec are unchanged.

## Why

A consumer project closed feature A (signed residual acceptances, consumed inside their window, `action.expiresAt` later) and started feature B. Every review admission of B re-verified A's recorded acceptances and failed:

- `criticalActionAuthority` returned the ACTIVE feature first for every kind, so A's reviewed commit was checked against B's feature id and PRD/spec digests (`RESIDUAL-PROOF-INTENT-MISMATCH` -> `CVL-CRITIC-FAILED` -> `CDP-REVIEW-ADMISSION`). The closed-feature branch of C34-RES (commit fd6bf4379) was only reached with no active feature.
- `verifySignedAction` refused `*-EXPIRED` whenever `expiresAt < now`. For an acceptance already consumed inside its window that turns a correct historical record into a failure from the day after `expiresAt`, for every later feature.

## What changes (`lib/critical-action-authorization-read.mjs`)

1. Authority order, residual kind only. With an active feature, `criticalActionAuthority` first applies the existing C34-RES rule (candidate is an ancestor of a closedFeatures `forCommit`, that feature's PRD and sibling `spec.md` resolve from the candidate tree, earliest qualifying close, a tie stays ambiguous) and returns that closed authority; if nothing qualifies or the tie is ambiguous or git fails, it falls back to the active feature exactly as before. Push, deploy and every other kind return the active feature first, unchanged. With no active feature nothing changes.
   - Edge, a candidate that is BOTH the closed `forCommit` and the active feature's own review candidate (no commit since the close): the ACTIVE feature wins. Reason: the commit alone cannot tell the two apart, the reviews that exist at that point are the active feature's (a closed feature's acceptance was reviewed before or at its close, normally strictly before), and this is exactly today's behaviour, so no regression for the follow-up feature. A candidate strictly before `forCommit` goes to the closed feature; a candidate with commits after `forCommit` never matches (not an ancestor) and stays on the active feature.
2. Expiry, residual kind only. `verifySignedAction` looks up the consumption ledger entry for this exact `proofSha256` and kind; with the earliest parsable `consumedAt` and a CLOSED authority, the acceptance is expired iff `consumedAt > expiresAt` (consumed inside the window stays valid at any later `now`). Without a parsable `consumedAt`, or with an active or carried authority, the now-based check is unchanged. The authority is resolved at most once per call (lazy, shared with the intent check), and the `NOT-CONSUMED` check that follows is untouched. An unconsumed proof past `expiresAt` and a proof consumed after `expiresAt` stay EXPIRED.

## Cases (`lib/critical-action-authorization.test.mjs`)

X2-1 closed acceptance verifies against the closed feature while B is active (and a record signed for B does not); X2-2 consumed inside the window stays valid after `expiresAt` (also `consumedAt == expiresAt`); X2-3 consumed after `expiresAt`, unconsumed, unparsable `consumedAt`, other kind or other proof -> EXPIRED; X2-4 active acceptance past `expiresAt` -> EXPIRED; X2-5 candidate after `forCommit` stays on B, candidate equal to `forCommit` with B active stays active, same candidate without an active feature is closed; X2-6 push and deploy keep the active feature first and a push consumed in its window is still `PUSH-PROOF-EXPIRED` past `expiresAt`.

One existing assertion is changed, with this reason: CF3 asserted `RESIDUAL-PROOF-EXPIRED` at `now` in 2099 for a closed acceptance consumed inside its window, which is exactly the behaviour this change removes (the briefed case "now after expiresAt, consumedAt before it -> verified"). The control now uses a proof consumed AFTER `expiresAt` (still EXPIRED); the removed expectation is covered the other way round by X2-2.

## Not changed / not proven

- Push and every non-residual kind (authority order and now-based expiry), the chat route, and the consumption ledger schema (`consumedAt` already exists).
- Not changed: `critic-verify-lifecycle.test.mjs`. Its residual cases inject `verifyResidualAcceptanceFn`/`residualAuthorizeFn`, so the real authority resolution is not reachable there without a new integration fixture; the suite still passes (34 of 34).
- Checks run in the slice clone, one at a time: critical-action-authorization (1/1 file, all X2 and CF cases), critic-verify-lifecycle 34/34, authority-seal-readers 19/19, critic-dispatch-preflight 150/150, guard-push-release-tag-ancestry 1/1.
- `critical-action-authorization.test.mjs` already exceeded 1000 lines before this change (1413); it grows by 107 lines of cases.
- A closed authority for a candidate strictly before an earlier closed feature's `forCommit` while a later feature is active is now preferred over the active feature; a signature must still verify against that feature's own id and digests, so this cannot widen what verifies, only which feature a historical record is checked against.
- The full Verify run was not made.
