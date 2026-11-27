# Antigravity on Windows: consumer findings of 2026-11-27 (input to C68)

PO report from a Windows 11 consumer repository on Antigravity (installed
`0.7.0+antigravity.20261127085829.085ee31`, i.e. C67C; `workspace: "branch"`,
`gates.human_approval: chat`, `gates.push_approval: chat`). The consumer's own
handover file stays private to that repository. Each claim was checked against
`feat/sprint-alfred` at `131cef55d` (C67F) by reading the code; nothing was run
on Windows here.

| # | Class | Claim | Check on C67F | Status |
| --- | --- | --- | --- | --- |
| 1 | P0 | `observeAntigravityHardEnforcement` joins `<root>/.git/agent-pipeline/run`; in a Git worktree `.git` is a pointer file (ENOTDIR), so the preflight fails closed with `antigravity-hard-enforcement-not-observed`; the SessionStart hook reports no initialized control path. | `lib/pipeline-start-preflight-hooks-core.mjs:120` confirmed. The same direct join exists in `hooks/antigravity-pretool-guard.mjs:330` and `:455` (bootstrap marker), `scripts/model-role-bootstrap.mjs:124`, `hooks/guard-dispatch.mjs:834/865`, `scripts/verify-evidence-producer.mjs:808`, `scripts/check-private-identifiers.mjs:27`, `lib/onboarding-continuity-c34-9.mjs:93`, `scripts/handover-rotate.mjs:53`. `discoverRepository` lives in `lib/worktree-lifecycle-support.mjs`. | confirmed, wider than reported |
| 2 | P0 | `WIN-AUTH-PRIVATE-ROOT` on every new `<worktree>/project`: ephemeral worktrees inherit parent ACLs and need a manual `icacls` per subagent run. | Raised in `lib/windows-authority-readiness.mjs:210`; worktree-specific behaviour not traced yet. | plausible |
| 3 | P0 | `git worktree add` fails with "Filename too long" (exit 128): 64-hex evidence file names (`accepted-delivery-contract-<sha256>.json`, `mini-plan-approval-<sha256>.json`) plus the Antigravity worktree path exceed 260 characters without `core.longpaths`. | `core.longpaths` is set only in disposable Critic checkouts (`scripts/critic-packet-preflight.mjs:143`); the names are built and checked with the full digest (`scripts/pipeline-state.mjs:405`, `:899`). | confirmed |
| 4 | P1 | `--profile mini` in chat mode blocks the Goldfish (`CVCT-ORIGINAL-APPROVAL-UNAVAILABLE`); changing mini to feature after `reopen-design` fails with `PO-ACK-CONTINUITY`. | `lib/pipeline-state-plan-approval-core.mjs:424-435`: a mini submission has a signed follow-up route (`observeMiniPlanApproval`) but in chat mode only accepts the onboarding bootstrap receipt; no chat follow-up route. Profile upgrade not traced yet. | confirmed (first half) |
| 5 | P1 | `prepare-dispatch critic` proposed the task id of a closed predecessor feature for a PO-exception build: `CGB-CONFLICT` at admit, `private-critic-binding-unavailable` in `guard-push`. | `scripts/critic-dispatch-preflight.mjs:560-575`: candidate ids come from every terminal dispatch record (`laterIds`), with no feature or range filter. | plausible |
| 6 | P1 | Antigravity Critic: `renderEnvelope` drops `strippedDispatchPaths`; the split does not filter `evidence/dispatch-record-*.json`; untracked `--evidence scratch/...` paths reach `requiredPaths` (`RDP-REQUIRED-PATH`). | `lib/critic-briefing-build.mjs:122-124` confirmed (only `renderBody` receives the list); `lib/critic-split.mjs:166` excludes `specs/*/evidence/` and backlog records, not root `evidence/dispatch-record-*` (C67C S3 fixed the bindings, not the split); `RDP-REQUIRED-PATH` in `lib/role-dispatch-preflight.mjs:185-202`. | confirmed (two of three), plausible (third) |

Acceptance asked by the PO, after the fix: a `workspace: "branch"` deep
Goldfish on Windows and Antigravity without manual `icacls` and without
`antigravity-hard-enforcement-not-observed`; `git worktree add` with the long
evidence names without a MAX_PATH error; one full cycle (Goldfish,
`agy-native-integrate`, `prepare-dispatch critic`, admit, Critic, finalize,
`guard-push`) without a workaround. Proof needs a Windows run; this machine
can only pin the mechanisms.
