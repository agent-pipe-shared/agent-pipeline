feat: C75 K security triage records a list of findings in one call with one reason per finding

R-13 (PO tile 2026-12-02). Held patch c75-k by Goldfish
C75-K-SECURITY-TRIAGE-TAKES-ONE-REASON-PER-FINDING-IN-ONE-CALL:
security-scan.mjs --record-triage-file scratch/<list>.json takes
[{id, decision, reason}] and writes the same single receipts in one atomic
write; one bad entry refuses the whole list; the pending-triage lines name the
form when more than one finding waits.

AI-Assisted: true
Dispatch: stage-0 (elephant)
