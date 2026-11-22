feat(agy,critic,briefing): enforce pro-tier critic parity, stamped dynamic envelope, and AC test floor

- Map `agents/critic.md` to `model: pro` via `AGY_RUNNER_AGENT_MODEL_OVERRIDES` in `agy-central-snapshot.mjs` while keeping `commandExecutionPolicy: sandbox` pinned, and refuse `AGY-CRITIC-TIER-DOWNGRADE` in `agy-native-goldfish.mjs` when a bound Critic child resolves to a Flash/Hydrogen model against a Pro review route.
- Scale the Antigravity Critic envelope tool budget dynamically via `criticToolBudget`, include delta `Batch scope (MP-07)`, `re-critic`, and `ordinal` lines on `ordinal >= 2`, stamp `pipeline-agy-critic-envelope:v1` across `<FILL MODEL>` replacement, and enforce `AGY-CRITIC-ENVELOPE-UNSTAMPED` in `antigravity-native-dispatch-coordinator.mjs`.
- Enforce `DBG-AC-TEST-REQUIRED` in `dispatch-briefing-build.mjs` when a `goldfish-implementor` slice bundles multiple `AC-*` criteria or multiple files under `command:<id>` without a writable test file.

AI-Assisted: true
Dispatch: stage-0 (elephant)
