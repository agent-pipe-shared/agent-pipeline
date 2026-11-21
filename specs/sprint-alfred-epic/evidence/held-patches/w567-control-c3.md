# Control slice C3 (trust-anchor slice 3) — result

- Checked commits: scratch clone commits a0c4a4a42 (move) and 4bb8b33da (test-only) over 088f2fdbb, the content of `w567-trust-anchor-slice3-lock-core.patch`.
- Checker: read-only fresh-context subagent (implement-tier model), questions of design section 5 "Control slice C3" plus duplicate, cycle and source-list questions.
- Verdict: **C3 GREEN**.

| Q | Verdict | Evidence (paths under plugins/pipeline-core/) |
|---|---|---|
| 1 lock set, its writer and its reader in the lock core only | yes | lib/pipeline-state-authority-lock-core.mjs; writer unexported; boundary suite pins it and forbids the facade to name it |
| 2 another file imports or calls the writer | no | only string and regex assertions in the boundary suite |
| 3 facade release path tests the witness before and after the lock-file read | yes | releaseContinuityLock body unchanged |
| 4 facade re-exports are the core's own bindings | yes | one `export { ... } from` for the five lock names; release, retire and atomic write stay in the facade |
| 5 moved bodies byte-identical, no duplicates | yes | side-by-side read; only added `export` keywords; the three extra helpers exist once, in the core |
| 6 import cycle and dead-zone exposure | cycle yes, no top-level read | core → plan-approval core → onboarding-continuity → facade → core; every use of the lock constants sits inside a function |
| 7 first onboarding source list should name the lock core | recommend: list it | the AFK exercise list covers the `interrupt-after-state-rename` exercise, which calls the inspector now in the lock core |
| 8 registry row, kernel list, threat model name the lock core | yes | lib/session-authority-registry.mjs row `state-push-challenge`; lib/guard-maintenance-window.mjs; docs/guard-maintenance-window-threat-model.md |

Carried forward to slice 4: add the lock core to the first hand-kept source list of lib/onboarding-continuity.mjs (C3 question 7).

Not proven: no Critic has read slice 3; Full Verify and PO acceptance pending.
