feat(pipeline-core): enforce parallel module-scoped correction fixers

Wire correction-wave-policy across dispatch-briefing, guard-dispatch, and
prepare-dispatch so Critic correction waves refuse unjustified goldfish-deep
escalations (DBG-CORRECTION-DEEP-UNJUSTIFIED) and single multi-module fixer
monoliths (DBG-CORRECTION-CROSS-MODULE-MONOLITH), while stamping
recommendedWaitTimeoutMs: 240000 for Codex child waiting.

AI-Assisted: true
Dispatch: stage-0 (elephant)
