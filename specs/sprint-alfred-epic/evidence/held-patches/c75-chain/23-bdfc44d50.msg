feat: C75 I a wave status derived from commits may release dependents when the registry cannot be read

T-S7 (PO tile 2026-12-02, draft ADR "a wave status derived from commits may
release dependents"): on a derivable registry fault the integration readiness
derives delivered slices from commits, dispatch records and path coverage,
labels them "delivered (derived from commits)" and writes nothing. Held patch
c75-i by Goldfish C75-I-A-WAVE-STATUS-DERIVED-FROM-COMMITS-MAY-RELEASE-DEPENDENTS.

AI-Assisted: true
Dispatch: stage-0 (elephant)
