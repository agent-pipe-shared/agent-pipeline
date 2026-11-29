# ADR-0024: Risk-Based Critic Staffing

## Status

Accepted during the 2026-07-05 measure wave. Revised for provider-neutral Phase 2 architecture on 2026-07-13.

**Governs:** docs/operating-model.md, harness/review-protocol.md, roles/elephant.md, roles/critic.md, policies/model-policy.md, templates/prompts/critic-review.md, plugins/pipeline-core/config/runner-profiles-v3.json, plugins/pipeline-core/lib/runner-profiles-v3.mjs, plugins/pipeline-core/lib/runner-profiles-v3.test.mjs, plugins/pipeline-core/lib/runtime-projection-v3.mjs, plugins/pipeline-core/lib/runtime-projection-v3.test.mjs, plugins/pipeline-core/lib/critic-route-v3.mjs, plugins/pipeline-core/scripts/codex-critic-selected-host.mjs, plugins/pipeline-core/lib/critic-skip-decision.mjs, plugins/pipeline-core/lib/critic-skip-decision.test.mjs, plugins/pipeline-core/scripts/check-critic-skip-coverage.mjs, plugins/pipeline-core/scripts/check-critic-skip-coverage.test.mjs

## Context

Critic staffing should follow risk and evidence rather than use the most expensive review path for every change. Historical observations supported a cascade for routine work, but they did not weaken blocking review for high-risk architecture, guardrail, or security changes.

## Historical Decision

The original decision introduced a mechanical auto-pass, a medium-risk cascade, non-blocking low-risk review, one bundled Critic per wave by default, and unchanged blocking review for high-risk and architecture/guardrail/security work.

## Phase 2 Revision (2026-07-13)

The kernel uses capability and independence classes rather than provider names:

- **Mechanical:** a Critic may be bypassed only when the entire diff is deterministically generated or purely format-normalized and evidence includes both the exact generating command and successful verification bound to the resulting content. A descriptive claim that work was mechanical is insufficient.
- **Low risk:** an independent review may run non-blocking and in parallel. Every finding and the explicit pass result still require disposition before the wave closes.
- **Medium risk:** start with the configured standard independent review capability. Escalate to the strongest configured independent review when there is a finding of at least major severity, an architecture/guardrail/security touch, or a contested disposition.
- **High risk and architecture/guardrail/security:** the strongest configured independent review is mandatory, blocking, and may not be replaced by a mechanical classification or lower-tier pass.
- **Wave staffing:** one bundled Critic is the default only when the reviewed items share a coherent risk boundary. It cannot merge unrelated high-risk decisions into an unreviewable batch.

Existing Claude assignments remain unchanged in the Claude projection. In the Codex projection, every Fable duty resolves to `gpt-5.6-sol` at the same assigned effort tier. Neither mapping changes the provider-neutral risk semantics.

## Consequences

Deterministic work avoids redundant judgment calls while medium and low risk can use proportionate review. High-risk work retains the strongest independent blocking path.

The cascade adds classification complexity. Misclassification is controlled by evidence requirements and by treating any architecture, guardrail, or security touch as a mandatory high-risk path.

## Rejected Alternatives

- Strongest-tier review for every mechanical diff: deterministic evidence can establish those bytes more reliably.
- No review or disposition for low risk: non-blocking does not mean ignorable.
- Non-blocking high-risk review: it allows work to proceed before the highest-impact findings are resolved.

## Follow-up

Continue collecting dated review outcomes. Any change to the cascade requires evidence that distinguishes mechanical, low-, medium-, and high-risk work.

## Addendum 2026-11-28 (0.7.0 reconciliation)

The Codex mapping of the Fable duties is no longer `gpt-5.6-sol`: `plugins/pipeline-core/config/runner-profiles-v3.json` is the current mapping (`gpt-6-sol`, `gpt-6-luna`); `gpt-5.6-*` survives only in the historical `runner-profiles-v2.json`. Model ids in this ADR are historical (ADR-0006 index note). The sentences "Escalate to the strongest configured independent review when there is ... an architecture/guardrail/security touch" and "High risk and architecture/guardrail/security: the strongest configured independent review is mandatory, blocking" are narrowed by the ADR-0014 amendment of 2026-10-09 (item 4): a blocking independent review stays mandatory for these classes, but the strongest tier applies only to genuinely critical architecture or security changes as one batched Critic; guardrail-only changes no longer escalate on their own unless security-critical, and every other diff runs on the review-tier route (`roles/critic.md`, `harness/review-protocol.md` line 58).

## Addendum 2026-11-29 (candidate 71): the normal Critic runs on the review tier, the high-risk Critic only for a zone the signed spec declares

**Authority.** PO tiles 2026-11-29 on the Claude Code Windows greenfield measurement (`specs/sprint-alfred-epic/plans/c71/claude-windows-time-measurement-2026-11-29.md`, section "PO decisions"). Register entry: `docs/state.md`, 2026-11-29.

**Why.** The narrowing above was not enforced. `scripts/critic-dispatch-preflight.mjs` mapped every trigger T1 or T2 to the duty `critic_high_risk`, and the Claude projection of both Critic duties resolved to Opus (`critic_normal` at effort medium, `critic_high_risk` at effort max). On top of that, `agents/critic.md` pinned `effort: max`. In the measured run, a T1 diff (a small family app with a PIN) sent all ten Critic children to Opus at effort max: 16 to 26 minutes per child, about 75 minutes on the critical path and 46 % of the run's output tokens. The correction rounds were correctly delta-scoped, so the cost came from route and effort, not from scope.

**Decision.**

1. **Normal Critic.** Every Critic dispatch that is not explicitly high risk (below) runs the duty `critic_normal`. On Claude this is the review tier: Sonnet at effort high. Codex keeps its `critic_normal` cell; Antigravity keeps `unavailable`. The trigger class T1 to T4 selects *whether* and *how blocking* a review runs (ADR-0014), never the high-risk duty on its own.
2. **High-risk Critic, a separate role.** The duty `critic_high_risk` gets its own Claude agent definition, `pipeline-core:critic-high-risk` (Opus at effort max), as the Codex route already has its own high-risk role. `pipeline-core:critic` no longer pins an effort level in its frontmatter; the route cell sets it.
3. **Who selects high risk: only the signed spec.** A batch runs the high-risk Critic only when the PO-signed spec of the feature declares a critical security or architecture zone (for example payments, the authentication of a multi-user system, cryptography) and the batch's diff touches that zone. The agent never selects it on its own. A trigger T1 or T2, a guardrail touch, or a risk class alone does not. The correction rounds of a high-risk batch run as delta reviews on the normal route, unless their own delta again touches the declared zone.
4. **Enforcement.** The preflight and the dispatch model enforcement refuse an Opus Critic dispatch with no declared zone (a typed refusal that names the zone field of the spec). They also refuse a normal Critic dispatch at an effort above the route cell. The MP-07 batch-scope and rationale lines stay required for the high-risk dispatch, and the rationale names the declared zone.

**What does not change.** The blocking rule for T1/T2 (ADR-0014), the delta scope of correction rounds (ADR-0116, ADR-0120), the PO exception route (ADR-0110), and the Codex and Antigravity cells.
