# C72 slice plan (2026-11-29)

Cut by file ownership from read-only scout maps of every finding in `intake-findings.md`. Each wave-1 slice owns its files alone; a later wave builds on the integrated chain. Paths are under `plugins/pipeline-core/` unless rooted. Build principle and PO tiles: `intake-findings.md`.

Route: clone-slice (held patch per slice) into the integration clone `scratch/agent-out/c72-int` (based on the real HEAD after the 71c apply and stamp). Since C71 the scratch-script scan refuses child_process helpers run from `scratch/`, so briefings name the tracked helpers in `scripts/clone-slice/`. A pilot slice (W1-B) proves the route inside a Goldfish before the fan-out.

## Wave 1 (no design latitude beyond the slice, no gate-semantics change except where a PO tile decided it)

| Slice | Findings | Owned files (+ their tests) |
|---|---|---|
| W1-A dispatch-briefing family | B6 (empty wave bug part), B25, B32, C1, C20, C21, C26 (shorter default test timeout), C43 (dispatch refusals) | scripts/dispatch-briefing.mjs, scripts/dispatch-briefing-support-1.mjs, scripts/dispatch-briefing-support-2.mjs, lib/dispatch-briefing-build.mjs, lib/module-dispatch-scope.mjs, lib/native-goldfish-host-return.mjs, lib/architecture-design.mjs |
| W1-B preparation CLIs (pilot) | B5 (uniform `--help`, PREP-ARGUMENT with values, rerun carries `--task-id`, model in the printed Agent call), B6 (depth/wave), B12 (reason and switch for full text), C39 (heartbeat), C43 (land-wave, slice-queue flags) | scripts/prepare-dispatch.mjs, scripts/module-slice-proposal.mjs, scripts/slice-queue.mjs, scripts/commit-pipeline-owned.mjs, scripts/codex-native-dispatch-prepare.mjs, scripts/capture-evidence.mjs, scripts/land-wave.mjs |
| W1-C delta driver and evidence reuse | B19 (crash, typed refusal, complete example, candidate choice and warning), C17, C31 (guardrail forward), B26 (reuse when only evidence-only commits follow the candidate) | scripts/critic-delta-round.mjs, lib/critic-diagnostic-producer.mjs, lib/critic-diagnostic-evidence.mjs, scripts/critic-diagnostic-evidence.mjs, scripts/verify-evidence-producer.mjs (finder only), scripts/register-feature-package.mjs, lib/feature-package-registration.mjs (delta and diagnostic lines only) |
| W1-D Critic briefing and spawn text | B5 Critic part (model in the spawn line, template tier follows the Spec zone), B27 (short aliases or file references instead of long hashes), C14, C24, C29 (compact bootstrap text), C30 (briefing first command), C40 | scripts/critic-dispatch-preflight.mjs, scripts/critic-round-cli.mjs (spawn text only), lib/critic-briefing-build.mjs, templates/prompts/critic-review.md (root and vendored), agents/critic.md, agents/critic-high-risk.md, skills/critic-review/SKILL.md, lib/dispatch-authorship-verify-core.mjs, scripts/dispatch-authorship-verify.mjs |
| W1-E1 signature wait (PO tile B10) | B10, D1, C33 | lib/guard/po-commands.mjs, lib/signed-proof-wait.mjs, scripts/proof-wait.mjs, scripts/push-init.mjs, a new stop check and its hooks.json entry |
| W1-E2 approval messages | C18, B8 (say the 30-minute window before signing, routine refreeze), B7 (the guard names the override route) | scripts/pipeline-state-c34-12.mjs, scripts/pipeline-state-c34-11.mjs, lib/human-guard-override-c34-3-core.mjs, lib/human-guard-override-c34-6-core.mjs, lib/guard/gate-strength-lane.mjs |
| W1-F1 close output and acceptance | B20/B23 (early lockfile warning), B28, B30 (PO tile: dismissed findings in the acceptance signature), C35, C36 | scripts/finish-feature.mjs, scripts/finish-feature-support.mjs, lib/sbom-close.mjs, lib/audit-bundle.mjs, lib/durable-evidence.mjs, lib/security-triage-receipt.mjs, lib/open-minors.mjs |
| W1-F2 planning readiness and ADRs | B14, B29 (materialize chosen drafts at approve-plan), C2, C3 | lib/architecture-entry-readiness.mjs, scripts/pipeline-state-c34-14.mjs, lib/architecture-effective-decisions.mjs, scripts/create-adr.mjs, scripts/design-review-receipt.mjs |
| W1-G guard wording and the read scan | C16 (text), C23, C38, B31 (tightening: the scratch-script scan covers reads outside the root) | lib/guard/shell-grammar.mjs, lib/grammar-denials-core.mjs, lib/guard/read-command-diagnosis.mjs, lib/guard/devplan-shell-lane.mjs, lib/guard/lifecycle-gate.mjs, lib/guard/denial-route.mjs, lib/guard/denial-telemetry.mjs, scripts/repair-map.mjs, lib/guard/scratch-script-write-scan.mjs |
| W1-H push guard on read-only git | C30 (push part: read-only `rev-parse`, `cat-file`, `log`, `show`, `diff-tree`, `grep`, `^{tree}`; no push route for a non-push command), C4 (plain `-m` with `( ) $`), RED-first negatives per Ruling 157 | hooks/guard-push.mjs, hooks/guard-push-part-1.mjs, hooks/guard-push-part-2.mjs |
| W1-I runtime and platform | B2 (wording, warning before signing), B3 (hard refusal on an unbound child), B11, B15 (detection and wording), B18 (typed lock refusal), C8, C13 | lib/hook-currentness.mjs, lib/pipeline-start-preflight-hooks-core.mjs, lib/pipeline-start-preflight-core.mjs, lib/model-role-host-identity.mjs, scripts/model-role-bootstrap.mjs, scripts/model-role-dispatch-select.mjs, lib/windows-owned-authority-backend.mjs, scripts/session-authority-repair.mjs, lib/session-authority-registry-part-2.mjs, lib/goldfish-commit-command-flow.mjs, lib/agy-host-commit-execution.mjs, lib/sandbox-failure.mjs |

Registrations (verify-suites, kernel lists, capability inventory, case-completion rows) are reported as follow-ups and done by one reconcile slice after the wave.

## Wave 2 (design first)

| Design | Findings | Constraint |
|---|---|---|
| D-S2 Critic recovery and verdict sealing | B17, B21, B24, B9, B22, CGB-CONFLICT, the recovery route (PO requirement), C44 (PO tile: narrow delta Critic), the B26 Critic role guard | the salvage input is runner-captured Critic output (source-return record, Claude subagent transcript, Antigravity send_message), never a file the Elephant can write; recovery is a mode of `critic-round close`; a SubagentStop or hand-back check validates and re-prompts a Critic like the Goldfish hand-back check |
| D-S1 host commit of parallel slices | B1, C27, C34, B4, C25, the evidence-only part of B19 | decide one rule: the host commit carries the dispatch's own RED evidence (then no new evidence-only class), plus the stage-0 writer exemption (ADR-0101 note) |
| D-B8 residual carry (PO tile) | B8 | bind an accepted residual to the finding lineage and the affected region digest |

## Deferred or excluded

B13 (hook latency, measure per runner first), B16 (read the refusal first), C5 (auto-seal is a new feature), C6, C10, C11, C15, C9, C41, C42, B7 propose-exception route, C12/C19 fallback policy, C28 Verify reuse, B20 delta-round exemption, C7 (scan resolution of scratch variables), C37 (git config proposal needs the PO's confirm rule).
