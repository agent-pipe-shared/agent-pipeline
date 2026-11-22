# Checklist — Critic Review

> Agent-Pipeline v0.1.0-draft · Phase 3 · Compact operative reference; why + verification live in the normative spec `harness/review-protocol.md` (+ `docs/operating-model.md`, ADR-0003/0014). Executable form: critic skill (`critic-review`) in `plugins/pipeline-core` (authored in parallel).

## Before dispatch (Elephant)

- [ ] Stage 1 green: verify passed + evidence artifact exists (no Critic on red builds)
- [ ] Trigger row determined (`harness/review-protocol.md` §2.1) and recorded for the gate decision
- [ ] Ownership annotation reconciled against the caller-held authoritative mandatory-check inventory: deterministic verify / semantic Critic / trajectory Critic / human risk; any exact assertion-fingerprint overlap is reported, never used to remove a check
- [ ] Model per row: the review-tier model standard · escalate to a higher-capability model for risk class high or any architecture/guardrail/security diff (MP-07)
- [ ] Isolation: A/G/S/T1 → **one** fresh independently briefed session Critic, no chat/history or implementer reasoning, refs-only bounded input, strict read-only/no-write/no-subdelegation, fixed candidate commit/diff, higher-capability route, JSON-schema-shaped verdict, and literal assurance `functional-equivalent-read-only; OS isolation not asserted`. This is the autonomous default and needs no extra PO gate. Runner-native isolation is an optional explicit escalation; inability to provide the default contract is a typed runtime failure.
- [ ] Dispatch contains ONLY paths/refs + metadata: spec path, diff ref, guardrail paths, evidence path, rigor/risk, trigger row, regelwerk SHA — no justifications, no chat history, no prior verdicts
- [ ] Uncommitted review target (B6): exact reviewed diff archived as an evidence artifact BEFORE dispatch (`git diff` snapshot, path named in the dispatch) — reviews stay reproducible and A/B-testable

## Run (Critic)

- [ ] Construct your input YOURSELF: run `git diff`, read spec + guardrails + evidence — nothing else
- [ ] Read-only bootstrap confirmed: runner-native lanes require write tools absent (else abort); the functional-equivalent lane invokes no write tool, mutating command, or delegation and discloses any host-exposed write capability as residual risk
- [ ] T1 assurance recorded: runner-native evidence, or exactly `functional-equivalent-read-only; OS isolation not asserted`; no OS-isolation or effective-model-identity claim
- [ ] Search harshly, report honestly — findings only with evidence
- [ ] Per finding: Gap · Risk (blocker/major/minor) · Evidence `file:line` · Spec/guardrail ref
- [ ] Trajectory section: were claimed checks actually executed per evidence (command + commit state + exit code)?
- [ ] Authorship (standard check, EL-01/EL-16): production diffs originate from dispatched fresh-context sessions (commit/session trailers, dispatch records) or from the orchestrator itself? Orchestrator-authored diffs outside `roles/elephant.md` — *EL-01* stage-0 = lifecycle-violation finding, severity ≥ major
- [ ] Documented-instead-of-fixed risks hunted: known gaps with TODO/comment but no owner + expiry date are findings, not mitigations (AP7/QG-06)
- [ ] Dependency reality check: every NEW import/package/action/image exists in the official registry under exactly that name, registry evidence (URL + pinned version) present (SEC-04 slopsquatting)
- [ ] Pipeline-deliverable reviews: language assignment of new artifacts per ADR-0011 checked (agent-facing English / human-facing German / primary-reader rule)
- [ ] Full translations of normative docs: rule/line-level parity checked per section (table rows, list items, Must/Must-not clauses counted both sides), not just heading parity
- [ ] After a "pure-prepend" bulk edit: `git diff --numstat` run, any file with deletions>0 flagged (not assumed to be a pure prepend)
- [ ] "Deliberately not flagged" rubric filled — "checked, ok" distinguishable from "not looked at"
- [ ] Skip rule: nothing CI/verify enforces; no style critique without spec/guardrail ref; no score
- [ ] "No findings" is a valid, welcome result — never invent findings to justify the run

## Verdict processing (Elephant)

- [ ] Findings failing the evidence bar or skip rule rejected with a short note
- [ ] EVERY blocker/major dispositioned: fix in a fresh Correction Goldfish dispatch for the complete declared batch / reject with justification / escalate to the PO
- [ ] Before re-dispatch: harness checklist first — briefing? context? tools/permissions? hooks? (G2/P1)
- [ ] Correction ownership: one fresh Correction Goldfish owns the complete declared batch by default (parallel module-scoped Correction Goldfish are admitted only when every finding is local to one module and architecture ownership separates the modules, ADR-0114) through its fixes and targeted retests, integrated before one batch correction-diff round until genuine PASS or an explicit PO decision (D190: no round count); preserve the batch identity across rounds and restarts, with no reset by renaming or repartitioning. A full request after round 1 requires the applicable PO course gate.
- [ ] Batch review: declare meaningful acceptance-criterion and evidence scope before implementation items begin, then freeze membership after Main integration and its tests. Dispatch one full Critic review for the integrated batch and a fresh Critic context for a correction-diff review only when its review trigger applies; never dispatch a Critic automatically per mini-item.
- [ ] Gate decision recorded: trigger row, dispositions, cycle count; telemetry line for the Critic run
- [ ] Shadow metrics, when available, bind this gate/cycle to exact candidate and tool/runner/schema versions; unavailable values are `unknown`, never zero, and do not change the verdict
