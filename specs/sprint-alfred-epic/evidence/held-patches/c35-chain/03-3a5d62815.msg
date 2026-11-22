fix(critic,carry): veto docs/contracts as content, clarify ADR-0111 repair and surface Codex Critic independence up front

- Add docs/contracts/** to VETO in lib/administration-documentation-paths.mjs so module contract updates are classified as product content (admitted as correction candidates by --add-delta-request and counted by isCorrectionPath) rather than skipped as documentation (P1-2).
- Track pendingTerminalAcceptanceFindingIds in lib/critic-lapsed-findings.mjs and surface ADR-0111 auto-resolution guidance in lapsedFindingsRepair and close-coordinator critic-standing so already code-corrected earlier findings never suggest --reason-class uncorrectable-past-authorship while awaiting terminal minor acceptance (P0-2).
- Expose expectedIndependence (sandboxedRole vs defaultFallback with approve-critic-acknowledgement) and carrierRequirement on next.codexCriticLaunch in scripts/prepare-dispatch.mjs, forwarding routeAssurance when present (P1-1).

AI-Assisted: true
Dispatch: stage-0 (elephant)
