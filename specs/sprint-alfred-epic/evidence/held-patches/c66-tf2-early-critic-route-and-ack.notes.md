# c66 TF2 — the native Critic route is probed before the design approval, and the fallback acknowledgement rides on the design signature (ADR-0123)

Applies AFTER the c66-int patch (it edits files that patch already changed; the patch is the delta `0365fcbc6110643ed87ebb94623e2254299b4dec..HEAD` of the slice clone, so `git apply --check` against a checkout without c66-int fails by design;
against the c66-int result it passes). Closest existing accepted criterion: AC-175 (a fresh bounded attempt under its unchanged Spec text); the PRD and the Spec are unchanged.

## Why

In the Codex greenfield run the native Critic route failed on WSL (child stdio error). The instruction-bound fallback then needed a separate PO acknowledgement signature that surfaced about 1.9 hours into Verify and Critic while the PO was away.
`describeCriticRouteAssurance` was called with `launchRoute: null`, so the route was never probed and always read conditional/unknown. ADR-0123 (accepted 2026-11-26, PO tile T5): probe the route before the design approval; when the fallback will be needed,
the design approval binding carries an optional acknowledgement so the one design signature covers it; the close accepts it in place of a separate one; a route that differs at Critic time asks the separate acknowledgement again.

## What it adds

- `lib/critic-route-assurance.mjs`
  - `probeCriticRoute({ runner, trigger, receiptPath, readText })`: a read-only probe, callable before the design approval. Codex: the existing `decideCodexCriticLaunchRoute` over the host's sandbox preflight receipt (the only I/O is that receipt read; no child process is launched).
    Claude and Antigravity: always the native route. `fallbackNeeded` is `true` only on evidence (a readable receipt with insufficient eligibility, a terminal code other than ok, or an invalid schema), `false` for a sandboxed or native route, `"unknown"` when nothing decides
    (no or unreadable receipt, unknown runner). It returns `probeSha256` (digest of runner, role, route and reason, never the machine path) and, only when the fallback is needed, `criticFallbackAck` `{ route: "<runner>:caller-authored-fallback", probeSha256 }`.
  - `describeCriticRouteAssurance` takes an optional `designFallbackAck`; for exactly the planned fallback route the notice and `closeAcknowledgement` say the design signature already carries it (`coveredByDesignSignature`). Without it the result is unchanged.
    The module's imports are pinned to `node:crypto` and the launch-route module: the Critic preflight imports it, and the preflight's import closure must stay read-only (test D216A).
- `lib/design-approval-binding.mjs`: optional binding key `criticFallbackAck` `{ route, probeSha256 }`, added exactly like `sealPlanSha256` (optional key lists, closed shape check, create and verify pass-through). A binding without it is byte-identical to before
  (a test pins the literal digest of an unchanged scenario). `describeCriticFallbackAck(binding)` is the one sentence the signing description shows; `criticFallbackAckOfBinding(binding)` is the validated read the close uses.
  `criticFallbackAckAtClose({ planApproval, packetId, runner, independence })` is the close decision: it returns the acknowledgement only when the stored design approval's binding validates, its digest is the one the design approval signed, and its route equals the route observed now
  (`<consumed packet's route runner>:<receipt independence>`). The approval mode is carried (`design-signature` or `design-chat-attributed-unattested`), never upgraded. Anything else returns null. It lives in this module, not in the assurance module, because of the closure rule above. No import was added to the binding module (test U3-19 still passes).
- `scripts/close-coordinator-support.mjs`: `assertCriticIndependenceForClose` keeps the separate acknowledgement first; if none exists it asks `criticFallbackAckAtClose` with the state's `planApproval`; the result carries `mode` `design-signature` or `design-chat-attributed-unattested`,
  never `signature`, so the coordinator's per-packet proof lookup is not triggered (`lib/audit-proof-collection.mjs` reads `state.planApproval.designApproval` itself for the design proof; that readback was not run end to end). When the design signature acknowledged another route, the refusal names that and the separate acknowledgement is asked as today.

## Checks (in the slice clone, one suite at a time)

RED before the first production edit (no evidence file was written; the output of that run is quoted here): `design-approval-binding.test.mjs` 65 tests, 58 pass and 7 fail (TF2-1, 2, 4, 5, 6, 7, 8; for example `Expected values to be strictly equal: 'undefined' / 'function'` for the missing `describeCriticFallbackAck`,
`{"ok":false,"code":"DAB-SHAPE","causes":[]}` for a binding carrying the new key); `critic-route-assurance.test.mjs` 12 tests, 7 pass and 5 fail (TF2-P1 to P5). TF2-1 was first run with a placeholder digest, which printed the unedited code's real digest of the scenario; that value is now pinned.
TF2-3 (shape refusals) passed in the RED run only vacuously, because the good binding it spreads did not exist yet; it was strengthened in place (it now asserts the closed object itself is accepted) before the implementation, and has never been weakened.
GREEN after the implementation: `design-approval-binding.test.mjs` 65 of 65, `critic-route-assurance.test.mjs` 13 of 13 (TF2-P6 pins the module's imports), `critic-dispatch-preflight.test.mjs` 137 of 137 (a first run with an import of the binding module into the assurance module was red on D216A, the read-only closure test; the decision was moved, the suite is green), `close-coordinator-refuses-a-required-critic-without-evidence.test.mjs` 40 of 40.

## Not changed / not proven

- Wiring OUTSIDE the six permitted files, so the signature does not yet carry the acknowledgement end to end: `scripts/pipeline-state-c34-13.mjs` (present-plan builds the binding: it must call `probeCriticRoute` and pass `criticFallbackAck` next to `sealPlanSha256`),
  `scripts/pipeline-state.mjs:858` (the legacy builder), the verify callers `lib/pipeline-state-plan-approval-core.mjs` and `scripts/po-human-approval.mjs` (they must pass the request's `criticFallbackAck` into `verifyDesignApprovalRequest`, or a request carrying it is refused as `DAB-BINDING-DRIFT`, which is the safe direction),
  and the spread of `describeCriticFallbackAck(physicalRequest.binding)` into the signing description at `scripts/po-human-approval.mjs:155`. Until those land, no binding carries the field and every close behaves exactly as before.
- The close decision is unit-tested as a pure function plus a source-order pin; `assertCriticIndependenceForClose` itself has no unit seam (it needs a consumed Critic packet, a lifecycle and a state), so its end-to-end run was not made. The full Verify was not made.
- `scripts/critic-dispatch-preflight.mjs` (in the write scope) is deliberately UNCHANGED. Its import closure may not reach the design-approval modules (they reach a private-store writer), so it cannot validate a stored binding itself; at Critic time its notice therefore still reads conditional and names the separate command, which is the safe over-statement.
  A caller that can validate the binding (the present-plan or bootstrap side) passes the result into `describeCriticRouteAssurance` as `designFallbackAck`. The preflight also still passes `launchRoute: null`, because no existing file fixes where the sandbox receipt lives; the probe itself is the new library capability.
- The probe needs a receipt path; the host-wide location of the sandbox receipt is not fixed by any existing file, so a caller supplies it. Without it the probe reports `"unknown"` and the notice stays conditional, as today.
- The state's `planApproval` is read at the close as the approval of the feature being closed (the coordinator already reads it so at `close-coordinator.mjs:329`); the binding's `featureId` is not compared with the active feature id because the two can legitimately differ after a feature-id change (K-25).
- The route comparison at the close is in effect by runner only: the consumed receipt records the label `caller-authored-fallback` but no launch reason, so any same-runner fallback matches an acknowledgement of that runner's fallback.
- `describeCriticRouteAssurance`'s `designFallbackAck` input (TF2-P5) has no caller in this delivery; it is the hook for the caller that can validate the binding, and can be dropped if that wiring is not wanted.
- This delivery changes no production behaviour on its own: nothing probes, builds, signs or verifies an acknowledgement until the outside files above are wired.
