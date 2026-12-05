# c78-w1-opus-xhigh: Lower Claude Code opus/max duties to opus/xhigh

Criterion binding: AC-264 (PO decision 2026-12-05). Base commit: `7f4c29fc96d831c926b8235811721b5b24639ea3`.

## What

- `plugins/pipeline-core/config/runner-profiles-v3.json`: lowered `duties.critic_high_risk.claude.effort` and `duties.advisory.claude.fallbacks[0].effort` from `"max"` to `"xhigh"`.
- `plugins/pipeline-core/config/routing-authority.json`: lowered `dispatchBoundAgents["plugins/pipeline-core/agents/consult-advisor.md"].effort` and `dispatchBoundAgents["plugins/pipeline-core/agents/critic-high-risk.md"].effort` from `"max"` to `"xhigh"`.
- `plugins/pipeline-core/agents/critic-high-risk.md`, `plugins/pipeline-core/agents/critic.md`, `plugins/pipeline-core/agents/consult-advisor.md`: updated `effort: xhigh` frontmatter and `critic-high-risk` prose/comments.
- `policies/model-policy.md`: updated MP-07 (line 128) from `Opus at effort max` to `Opus at effort xhigh`.
- `pipeline.user.yaml` & `plugins/pipeline-core/lib/runner-profile-migration-v3-support.mjs`: updated `core_registry_sha256` to `b5ee09457efb245b2db45e9156b10458d7ef895e6c6f23a40cb0add6f9f16617`, lowered Claude `critic_high_risk` and `advisory.claude.fallbacks[0]` to `"xhigh"`, and added outgoing digest `38ed08009ab5f2d64a7cbf50281ed6aaa68ef64f40c6587839bd22588a53ba8e` to `KNOWN_OLDER_REGISTRY_SHA256` so `check-routing-projections` and existing V3 project migrations stay green.
- `plugins/pipeline-core/scripts/advisory-host-bridge.mjs` & `plugins/pipeline-core/lib/advisory-lifecycle-v2.mjs`: updated hardcoded `duty.advisory.fallback` effort checks from `"max"` to `"xhigh"`.
- Updated affected non-protected test pins across `runner-profiles-v3.test.mjs`, `dispatch-policy.test.mjs`, `dispatch-model-enforcement.test.mjs`, `advisory-coordinator.test.mjs`, `advisory-host-bridge.test.mjs`, `advisory-lifecycle-v2.test.mjs`, `role-route-preflight.test.mjs`, `model-role-dispatch-select.test.mjs`, `critic-dispatch-preflight.test.mjs`, `prepare-dispatch.test.mjs`, `critic-claude-host.test.mjs`, `guard-dispatch-model.test.mjs`, `guard-dispatch.test.mjs`, `check-routing-projections.test.mjs`, `opus-critic-only-batched-for-architecture-and-security.test.mjs`, and `claude-windows-greenfield-lifecycle-not-walkable.test.mjs`.

## Deliberately not changed

- Codex `gpt-6-sol / max` duties (`duties.critic_high_risk.codex`, `duties.advisory.codex`) and all Codex `max` test pins.
- Legacy `v1`/`v2`/`fable` migration fixtures (`p3b-runner-conformance.test.mjs`, `runner-profile-migration-v2.test.mjs`, `directDefaults.claude.duties.review` which maps to `sonnet`).
- `roles/critic.md`, `templates/prompts/critic-review.md`, `skills/critic-review/SKILL.md`, and `policies/model-policy.md` lines 148/474 (outside briefed file list; doc-contracts and vendored canon checks pass without changing them).
- Derived `plugins/pipeline-core/reader-inputs/` and `doc-reader-documentation-snapshot.mjs`, and all protected test files (`TP-1`..`TP-13`).

## Verification

- All targeted suites, `check-routing-projections`, `GMWKC01`, and `post-sitting-checks` (10/10 GREEN) passed in the clone `scratch/clones/c78-w1-opus-xhigh`.
- `c78-w1-claude-opus-xhigh.patch` applies cleanly to `7f4c29fc9` (`git apply --check` exit 0) and passes `c78-w1-claude-opus-xhigh.check.test.mjs`.
