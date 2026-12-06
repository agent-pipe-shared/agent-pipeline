# C78 W4b-1 — PO Decision 1A (revised): Antigravity neon-high / carbon-high Critic routing, Antigravity R1/R2+ effort parity, and Codex critic_high_risk xhigh (AC-264)

Chain order: this held patch stacks on `0cd6791b7` plus the 8 C78 Wave 1–3 patches (`specs/sprint-alfred-epic/evidence/held-patches/c78-chain/01-c6ce418b2.patch` through `08-cb6dd3181.patch`), `c78-w4-split-delta-economy.patch`, and `c78-w4-land-wave-red-3a.patch` (committed in the build clone as `27a819b096767c9773e2b1b3b8a26169747ed915`). It does NOT apply directly to an unstacked `0cd6791b7` checkout because prior C78 waves already modified `pipeline.user.yaml`, `runner-profiles-v3.json`, `runner-profile-migration-v3-support.mjs`, `critic-round.mjs`, `critic-round.test.mjs`, `runner-profiles-v3.test.mjs`, and `check-routing-projections.test.mjs`.

Criterion binding: `AC-264` (`specs/sprint-alfred-epic/spec.md`).

## What it changes

1. **V3 Routing Registry (`plugins/pipeline-core/config/runner-profiles-v3.json`):**
   - `duties.critic_normal.antigravity.selector`: changed from `{ "kind": "alias", "value": "inherit" }` to `{ "kind": "model-id", "value": "gemini-4-neon-high" }`, keeping `effort: "high"`.
   - `duties.critic_high_risk.antigravity.selector`: changed from `{ "kind": "alias", "value": "inherit" }` to `{ "kind": "model-id", "value": "gemini-4-carbon-high" }`, keeping `effort: "high"`.
   - `duties.critic_high_risk.codex.effort`: lowered from `"max"` to `"xhigh"` (leaving `duties.advisory.codex` on `"max"`).
2. **Migration Digest & Project Authority (`plugins/pipeline-core/lib/runner-profile-migration-v3-support.mjs`, `pipeline.user.yaml`, `.codex/agents/critic-high-risk.toml`):**
   - Registered the outgoing C78-W1 digest `b5ee09457efb245b2db45e9156b10458d7ef895e6c6f23a40cb0add6f9f16617` in `KNOWN_OLDER_REGISTRY_SHA256`.
   - Updated `pipeline.user.yaml` `core_registry_sha256` to `201ac99295a961954c47dc13683b69d71fae419a9272e164401694ced650f52c` and updated the three Critic duty entries (`critic_normal.antigravity`, `critic_high_risk.antigravity`, `critic_high_risk.codex`).
   - Re-projected `.codex/agents/critic-high-risk.toml` via `runner-profile-migration-v3.mjs apply --root . --activate` (`model_reasoning_effort = "xhigh"`).
3. **Antigravity Critic Round Effort Parity (`plugins/pipeline-core/lib/critic-round.mjs`):**
   - In `deriveAutoRoundInputs` (when `options.effort === undefined`), both `claude` and `antigravity` now default to `out.delta === true ? "medium" : "high"` (R1 full review and `confirmFullRound` stay `high`; R2+ delta re-critic defaults to `medium`), while `codex` stays `"medium"`.
4. **Model-Family Route Source Stability (`plugins/pipeline-core/lib/model-family-route-source.mjs`):**
   - Explicitly preserves `highRisk.effort = "max"` alongside `highRisk.selector = "gpt-6-astra"` in `registeredModelFamilyTaskRoutes()` so the r3 family target proposal (`codex:frontier:max` -> `gpt-6-astra`) does not collide with `profile.epic.design_phase` (`codex:frontier:xhigh` -> `gpt-6-sol`) after lowering historic `critic_high_risk.codex.effort` to `"xhigh"`.
5. **Non-Protected Test Updates:**
   - Updated `critic-round.test.mjs`, `runner-profiles-v3.test.mjs`, `check-routing-projections.test.mjs`, `antigravity-native-goldfish-dispatch-needs-consent-and-has-no-parent-binding.test.mjs`, and `codex-critic-host.test.mjs` (`CCH036`, `CCH112`).

## Tests & Verification (run in stacked clone `scratch/clones/c78-w4b-routing`)

- Test-first RED evidence: `evidence/c78-w4b-critic-routing-neon-carbon-red-evidence.txt` (wrapped exit code `1`; 4/4 failing suites before production edits).
- `check-routing-projections.mjs`: `exit 0`.
- `check-routing-projections.test.mjs`: `58/58` checks passed (`exit 0`).
- `runner-profiles-v3.test.mjs`: `30/30` cases passed (`exit 0`).
- `role-route-preflight.test.mjs`: `18/18` pass (`exit 0`).
- `model-role-dispatch-select.test.mjs`: `11/11` pass (`exit 0`).
- `critic-dispatch-preflight.test.mjs`: `152/152` pass (`exit 0`).
- `prepare-dispatch.test.mjs`: `98/98` pass (`exit 0`).
- `critic-round.test.mjs`: `27/27` pass (`exit 0`).
- `dispatch-model-enforcement.test.mjs`: `39/39` pass (`exit 0`).
- `guard-dispatch-model.test.mjs`: `15/15` pass (`exit 0`).
- `guard-dispatch.test.mjs`: `98/98` pass (`exit 0`).
- `critic-route-v3.test.mjs`: `9/9` pass (`exit 0`).
- `antigravity-native-goldfish-dispatch-needs-consent-and-has-no-parent-binding.test.mjs`: `21/21` pass (`exit 0`).
- `codex-critic-host.test.mjs`: `141/141` pass (`exit 0`).
- `codex-critic-session-route.test.mjs` (`--private-tmp`): `5/5` pass (`exit 0`).
- Model-family suites (`model-family-route-source.test.mjs`, `model-family-approval-request.test.mjs`, `model-role-bootstrap.test.mjs`, `model-family-invocation.test.mjs`, `model-family-approval-with-automatic-version-upgrades.test.mjs`): all passed.
- `guard-maintenance-window-kernel-closure.test.mjs` (`GMWKC01`..`GMWKC10`): `11/11` pass (`exit 0`).
- `scripts/post-sitting-checks.mjs --root scratch/clones/c78-w4b-routing`: `10/10` GREEN (`exit 0`, `architecture-boundary` 0 findings).

## Deliberately not changed

- `duties.advisory.codex` (stays `gpt-6-sol / max`).
- `AGY_NATIVE_TIERS` in `model-role-route-source.mjs` (`"duty.critic_normal": "inherit"`, `"duty.critic_high_risk": "inherit"` for Antigravity `invoke_subagent`'s native `Model` enum `flash_lite|flash|pro|inherit`, separate from V3 concrete model IDs).
- `agy-native-integrate.mjs` and `land-wave.test.mjs` (owned by sibling slice `c78-w4b-agy-integrate-preserve-polish`).
- Derived `plugins/pipeline-core/reader-inputs/` and `doc-reader-documentation-snapshot.mjs`, protected test files (`TP-1`..`TP-13`), and `architecture-contract-bypass-ratchet`.
