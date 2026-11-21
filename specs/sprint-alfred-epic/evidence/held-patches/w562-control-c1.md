# Control slice C1 (trust-anchor slice 1) — result

- Checked commit: scratch clone commit c882996d7 (slice 1, parent d40f51389), the content of `w562-trust-anchor-slice1-owner-slot.patch`.
- Checker: read-only fresh-context subagent (implement-tier model), questions of design section 5 "Control slice C1" plus one leak question.
- Verdict: **C1 GREEN** (questions 1-9 yes, question 10 no leak found, question 11 open as the design expects).

| Q | Verdict | Evidence (paths under plugins/pipeline-core/ in the stack) |
|---|---|---|
| 1 slot has no import | yes | lib/pipeline-state-authority-owner-slot.mjs (only `import.meta.url`) |
| 2 Error properties restored in finally on every path | yes | slot: saved with own-vs-inherited, finally restores or deletes; unrestorable is a refusal; N6 covers custom, absent, as-found |
| 3 order shape, caller, set-once | yes | slot claim body; N6 asserts shape before caller |
| 4 exactly three exports | yes | slot; boundary suite pins the list |
| 5 facade claims in one top-level statement before the direct run, cannot throw out of load | yes | scripts/pipeline-state.mjs, IIFE with try/catch after the import block |
| 6 exactly one non-test call site | yes | facade only; source case in the boundary suite |
| 7 onboarding-continuity call sites keep argv and options | yes | three call sites, only the callee name changed |
| 8 registry row, kernel list, threat model name the slot | yes | lib/session-authority-registry.mjs row 37; lib/guard-maintenance-window.mjs; docs/guard-maintenance-window-threat-model.md |
| 9 N1-N6 stand in the registered suite | yes | scripts/architecture-boundary-check.test.mjs, registered as `architecture-boundary-check-tests`; module-dependent steps wait for slices 2-6 as section 3.5 allows |
| 10 facade export hands a callback's return value back (key leak) | no leak found | `run` returns an exit number; `acquireContinuityLock` passes the owner nonce only through `LOCK_TOKEN_RE`; the 45 `deps.x(` sites inside `runStateSource` were not all traced |
| 11 native-Windows four-order case | open | no win32 branch, no platform entry |

Residuals carried to C2 and later: the `runStateSource` callback sites were not all traced; a caller that replaces `Object.prototype.toString` could pass the nonce regex (design section 7 item 2, code that replaces intrinsics); native Windows and the permission model unmeasured.

Suites on the integrated stack after slice 1 (stack commit faa11730, Coordinator run, private TMPDIR): boundary, kernel closure and four native-host suites 191/191; finalizer, finalizer regression and po-human-approval 309/309; close-path e2e and design-approval-route e2e 33/33; human-guard-override plus the revised-native-design pin 204/207 with 2 red (Q9 D55 and case iii, both `SDC-AUTHORITY-UNAVAILABLE: domain-ancestor-unsafe`, environmental, red at the base as well) and 1 skipped.

Not proven: no Critic has read slice 1; Full Verify and PO acceptance pending.
