fix(po-approval): C66 show signature expiry in the PO's local time first

- expiryText (lib/critical-action-approval-card.mjs) now leads with this
  machine's wall-clock time, naming the IANA zone and the offset at the
  expiry instant (daylight saving correct), followed by the unchanged UTC
  rendering and stored ISO value. A UTC machine, an unknown or malformed
  zone, or an unreadable time shows the UTC rendering alone.
- criticalActionApprovalCard and signingCeremonyCard take an optional
  timeZone (default: the runtime-resolved zone) so the push/critical card
  and the guard-override ceremony card render the same way and tests pin an
  explicit zone.
- The authorize-critical card's decline part now says what declining means
  with a passphrase-protected key (not entering the passphrase) instead of
  "approval cancelled" (follows C66-SIGNONCE).
- Add C66-LOCALTIME cases (Europe/Berlin winter and summer, a date that
  differs from the UTC date, America/New_York, UTC and invalid zones, the
  guard-override card) to critical-action-approval-card.test.mjs; the
  existing UTC pins stay unchanged.

AI-Assisted: true
Dispatch: stage-0 (elephant)
