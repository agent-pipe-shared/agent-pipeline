# c67 TF2W — present-plan probes the Critic route and binds the fallback acknowledgement into the design approval; the verify callers pass it; the signing description names it (ADR-0123)

Applies to the repository HEAD at 390c4f822 (candidate 66x as applied and installed, which contains C66 TF2); `git apply --check` is green against it. Closest existing accepted criterion: AC-175 (a fresh bounded attempt under its unchanged Spec text); the PRD and the Spec are unchanged.

## Why

C66 TF2 shipped the library only (`probeCriticRoute`, the optional binding key `criticFallbackAck`, `describeCriticFallbackAck`, `criticFallbackAckOfBinding`, `criticFallbackAckAtClose`). Nothing called it, so no binding carried the field and the Codex fallback acknowledgement still surfaced as a separate signature at the close.
This delivery is the wiring named in the c66 TF2 notes, section "Not changed / not proven".

## What it adds

- `scripts/pipeline-state-c34-13.mjs` (present-plan) exports the new `criticFallbackAckForPresentation(deps)`. It lives in this script, not in `lib/pipeline-state-plan-approval-core.mjs`, because that module is in the guard kernel's import closure and the new import would have reached `critic-route-assurance.mjs` from it (test GMWKC01, see "Not changed" for its state). The helper probes the Critic route for the runner of the session (`criticRunnerFromEnv(deps.env ?? process.env)`, then `probeCriticRoute`) and returns `{ criticFallbackAck }` ONLY when the probe shows the fallback is needed, else `{}`. A native (Claude, Antigravity) or sandboxed route and an `unknown` probe add nothing, so every such binding is byte-identical (a test pins the literal digest). Never throws.
- `lib/pipeline-state-plan-approval-core.mjs`: `observeDesignApprovalRequest` passes the presented binding's `criticFallbackAck` into `verifyDesignApprovalRequest`, exactly like `sealPlanSha256` (no new import).
- present-plan (`scripts/pipeline-state-c34-13.mjs`) and the legacy companion builder (`scripts/pipeline-state.mjs`, which imports the helper from the script): spread `criticFallbackAckForPresentation(...)` into `createDesignApprovalBinding` next to the seal plan digest. The legacy builder only predicts the request path, so it passes `{}` (process environment, no receipt).
- `scripts/po-human-approval.mjs`: the signing observation passes the request's `criticFallbackAck` into `verifyDesignApprovalRequest`, and the signing description spreads `describeCriticFallbackAck(physicalRequest.binding)` after the open-findings statement and before the complete binding, so the PO reads what the one design signature also acknowledges.
- `lib/design-decision-bindings.mjs` (`verifyBasis`) and `lib/critic-accepted-contract-core.mjs`: the same pass-through. Without it a request carrying the field would be refused as `DAB-BINDING-DRIFT` (the safe direction, but it would break the close path for exactly the bindings this delivery creates). `lib/critic-accepted-contract.mjs` imports `verifyDesignApprovalRequest` but never calls it; unchanged.
- Tests (`lib/design-approval-binding.test.mjs` C67-1 to C67-4; `scripts/po-human-approval.signing-handoff.test.mjs` C67-5, case count pin 6 to 7).

## Receipt path

No file fixes where the host's Codex sandbox preflight receipt lives (the Critic preflight itself passes `launchRoute: null` / an injected `deps.criticLaunchRoute`, never a path). So production passes no receipt: for Codex the probe answers `unknown` and nothing changes; for Claude and Antigravity it answers false and nothing changes.
`deps.criticReceiptPath` and `deps.criticReceiptReadText` are the only seam (read by the helper from the dispatch deps that present-plan already receives); no production code sets them. This is a deliberate no new I/O path choice: the code is wired and tested, but no real binding will carry the acknowledgement until a caller supplies a receipt path.

## Checks (in the slice clone, one suite at a time)

RED before the first production edit (output stayed in the clone, no evidence file in the checkout): `design-approval-binding.test.mjs` 69 tests, 65 pass and 4 fail (C67-1 `Expected values to be strictly equal: 'undefined' / 'function'` for the missing `criticFallbackAckForPresentation`; C67-2; C67-3 `./pipeline-state-plan-approval-core.mjs passes criticFallbackAck on`; C67-4 `present-plan`).
C67-5 was not run on its own before the implementation: it is a source pin whose subject (`describeCriticFallbackAck(physicalRequest.binding)` in the description) did not exist in the base file. C67-4's source window was widened from 400 to 700 characters after the implementation because the comment pushed the pinned call past the first window; the assertion itself is unchanged.
GREEN on the final state: `design-approval-binding.test.mjs` 69 of 69, `po-human-approval.signing-handoff.test.mjs` 7 of 7, `critic-dispatch-preflight.test.mjs` 137 of 137, `po-human-approval.test.mjs` 253 of 253, `pipeline-state.test.mjs` 1 of 1 (its own count), and the held-patch check file 3 of 3.
`guard-maintenance-window-kernel-closure.test.mjs` (GMWKC01) is RED with 3 violations on the unpatched repository too (`register-feature-package.mjs` to `commit-pipeline-owned.mjs`, `critic-route-assurance.mjs` to `codex-critic-launch-route.mjs`, `commit-pipeline-owned.mjs` to `running-goldfish-scope.mjs`); the patched clone reports the same count, and this delivery adds no violation. The first attempt, with the helper in the plan-approval core, did not add one either; the helper was moved anyway to keep that kernel-reachable module free of a new import. The pre-existing red is not repaired here (a guard surface, out of scope).

## Not changed / not proven

- present-plan end to end is NOT run with a probe that needs the fallback: that case can only be written in `scripts/pipeline-state.test.mjs` (owned by a parallel slice). Named case for that suite: a present-plan with `deps.env = { CODEX_SESSION_ID }`, `deps.criticReceiptPath` and `deps.criticReceiptReadText` returning an insufficient receipt produces a state whose `planPresentation.designApprovalBinding.criticFallbackAck` is set and whose request still verifies; the same with a Claude environment produces a binding without the key. Here the helper, the binding, the verify round trip and both call sites (source pin) are tested.
- The signing description is covered by a source-order pin plus the existing pure `describeCriticFallbackAck` cases (TF2-4); no real-repository signing observation was run (no existing test builds one for the design kind).
- `scripts/critic-dispatch-preflight.mjs` is unchanged and nothing in the preflight closure imports the binding module; the helper lives in the plan-approval module, which the preflight does not import (a test asserts the preflight source names neither the probe nor the field).
- The close side (`assertCriticIndependenceForClose`) was not touched and its end-to-end run was not made; the full Verify was not made.
