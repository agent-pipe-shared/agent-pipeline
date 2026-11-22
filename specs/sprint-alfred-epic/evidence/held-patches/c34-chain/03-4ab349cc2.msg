fix(authority): restore member preimage on failed producer update and retry item-check refresh in simultaneous stops (C34-NGSP9D)

- Roll back the overwritten member record when updateMembership fails before
  producer publication in advanceOwnedSessionAuthorityMember,
  releaseSessionAuthorityMember, and releaseLostSessionAuthorityMember,
  eliminating the reference-preimage-changed livelock on concurrent stops.
- Wrap the item-check refresh boundary in completeNativeGoldfishAuthority inside
  nativeBoundaryRounds with idempotent check recording.

AI-Assisted: true
Dispatch: stage-0 (elephant)
