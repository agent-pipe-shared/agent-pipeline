refactor(harness): extract guard-split-map lexer under line bound and normalize top-level unit boundaries (C34 Wave 0)

- Extract pure lexer and pattern helpers from harness/scripts/guard-split-map.mjs into harness/lib/guard-split-map-lexer.mjs (1,005 -> under 1,000 lines), preserving export surface byte-for-byte.
- Normalize single-line top-level import/const boundaries in guard-dispatch, onboarding-continuity, pipeline-state, and setup.mjs for mechanical extraction.

AI-Assisted: true
Dispatch: stage-0 (elephant)
