fix(forensics,usage-ledger): harden own-session audit scan bounds, add sanitized segment forensics and expose turnTiming

- Raise default LIMIT.headBytes to 8 MiB and LIMIT.scanBytes to 512 MiB in lib/runner-own-session-audit.mjs and count 0-byte rollout files under scan.emptyCandidateFiles instead of scan.skippedCandidates so unrelated large session_meta lines or empty files do not degrade completeness to partial (P0-3).
- Expose distinct turnContextCount, humanTurnCount and assistantResponseCount alongside content-free per-segment forensics (preFirstTurnMs, activeTurnMs, signatureWaitMs, humanTurnIntervalsMs, responseUsageCount, summedResponseUsage, refusalCounts, toolNameCounts) in lib/runner-own-session-audit.mjs (P0-3, P2).
- Expose top-level turnTiming (preFirstTurnMs, activeTurnMs, postLastTurnMs) and a rendered Turn timing line in lib/usage-ledger-core.mjs while preserving the pinned totals object shape (P2).

AI-Assisted: true
Dispatch: stage-0 (elephant)
