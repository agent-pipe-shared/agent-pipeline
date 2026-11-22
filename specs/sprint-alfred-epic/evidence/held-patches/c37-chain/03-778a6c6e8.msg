feat(critic-delta): enforce --numstat delta sizing, prose-free delta-targets, and mechanical hunk confinement

- Weigh Round >= 2 delta Critic splits (`isDeltaCriticResult`) by `git diff --numstat` (`added + deleted`) and fractional micro-touch weight (`<= 25` diff lines = `0.25` file equivalents) so small multi-file corrections stay 1 fast Delta Critic unless changed lines exceed `SPLIT_MAX_PART_LINES`.
- Add `lib/critic-delta-confinement-core.mjs` and `lib/critic-delta-targets.mjs` to emit sandbox-safe, prose-free `delta-targets.json` (`pipeline.critic-delta-targets.v1`) during `prepare-dispatch.mjs critic` and `session-critic-finalizer.mjs admit`.
- Apply deterministic, idempotent `constrainDeltaVerdictToDiffHunks` (`CRL-DELTA-FINDING-OUTSIDE-HUNKS`) in both `critic-source-return.mjs` and `session-critic-finalizer.mjs` so newly opened out-of-hunk findings on untouched code are mechanically quarantined without breaking Source-return digest parity across Claude, Codex, and Antigravity.

AI-Assisted: true
Dispatch: stage-0 (elephant)
