feat(split,fanout,hooks): enforce >3k LOC full-round module split, default enforce fanout, and parallel wave gate

- Split Full Round 1 Critic reviews (`!isDeltaCriticResult`) even when `remaining.length <= SPLIT_MAX_CHANGED_FILES` whenever total candidate LOC exceeds `SPLIT_MAX_PART_LINES` across multiple modules or heavy parts, and cap multi-module bin packing at `SPLIT_MAX_PART_LINES`.
- Switch `DEFAULT_FANOUT_CONFIG.mode` to `"enforce"` (with fail-safe `"shadow"` fallback on malformed explicit mode strings) and raise `DEFAULT_FANOUT_CONFIG.tierCaps.critic` to `6`.
- Add `lib/parallel-wave-gate.mjs` and wire `FANOUT-WAVE-INCOMPLETE` and `CODEX-WAIT-TIMEOUT-TOO-SHORT` across Claude (`guard-dispatch.mjs`), Codex (`codex-hooks.json`, `codex-pretool-guard.mjs`), and Antigravity (`hooks.json`, `antigravity-pretool-guard.mjs`).

AI-Assisted: true
Dispatch: stage-0 (elephant)
