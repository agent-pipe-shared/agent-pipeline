perf(guard): C75 H the lifecycle gate trusts a bound onboarding-readiness receipt for 15 minutes

T-LAT (PO tiles 2026-12-02: build it, lifetime 15 minutes; ADR-0127 addendum
of 2026-12-02): readSessionReadiness reuses a ready result bound to plugin
version, runner, root, git dir, HEAD, onboarding source, authority files,
handover, consent marker and the private onboarding history; any mismatch,
an unreadable entry or an age over 15 minutes runs the full inspection, and a
refusal is never cached. In-process: 702 ms full inspection, 0.9 ms receipt hit.
The ADR line itself (5 -> 15 minutes) is a main-repo doc commit. Held patch
c75-h by Goldfish C75-H-THE-LIFECYCLE-GATE-TRUSTS-A-BOUND-ONBOARDING-READINESS-RECEIPT-FOR-15-MINUTES.

AI-Assisted: true
Dispatch: stage-0 (elephant)
