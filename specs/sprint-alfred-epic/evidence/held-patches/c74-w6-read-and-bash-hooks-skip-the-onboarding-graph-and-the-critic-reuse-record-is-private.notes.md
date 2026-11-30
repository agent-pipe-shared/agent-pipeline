# c74 W6 — the Critic-child continuity reuse record is private; the Read/Bash import-graph half is NOT delivered (blocked outside the write scope)

Applies AFTER c74-int head `697bdfc0d` (candidate 74 with W5): the patch is the delta on top of it (it edits the same files) and does NOT apply to a checkout without it. Order: apply candidate 74 with W5 first, then this patch (`git apply --check` on the integration clone: exit 0; against the unpatched real repository an exit 1 is expected).
The criterion binding is AC-264, the closest existing accepted criterion; the PRD and the Spec are unchanged.

## What it adds (item 2, delivered)

- `lib/pipeline-start-preflight-observe-core.mjs`: the C74 W5 continuity reuse record moved from `scratch/preflight-continuity-reuse.json` to `<git-common-dir>/agent-pipeline/preflight-continuity-reuse.json`, the private per-repository tree. The directory is created and hardened through the existing `ensureAgentPipelineRoot` (`lib/hardened-private-directory.mjs`), the common directory is resolved with the existing `resolveGitCommonDir` (`lib/guard-dispatch-budget-core.mjs`); the file is written with mode 0600. Seal, binding (root, plugin version, ruleset identity), one-hour age bound, parent status `ready`, reusable-observation check and every invalidation are unchanged. A record under `scratch/` is no longer read and never written; `scratch/` no longer has to exist. Outside a Git repository there is no common directory: no record is written and a Critic child reads in full. File length 984 -> 991 lines (bound 1000).
- `scripts/pipeline-start-preflight.continuity-drift.test.mjs` (14 of 14, was 13): the C74-W5-REUSE cases now run in a `git init` fixture and read/write the private path; new `C74-W6-REUSE-PRIVATE` (a correctly sealed record under `scratch/` is ignored and the child reads in full; the parent writes nothing under `scratch/`; a non-repository leaves no record and reads in full); `C74-W5-REUSE-WRITE` now also asserts the private tree is created without any `scratch/`. The planted-file cases create the private directory first (it does not exist before a parent run); no assertion was weakened.
- `hooks/pretool-dispatch-latency.test.mjs`: comment only in LAT-4, naming the blockers below. The case list is unchanged (`SendMessage`, `WebFetch`).

## Not delivered: Read/Bash skip the onboarding graph (item 1)

Measured, not assumed. The extended LAT-4 (Read, Bash added) was written first and was RED (`evidence/C74-W6-...-red-evidence.txt`: `Read: onboarding-continuity.mjs is only for an enrollment decision`). The three briefed files were then changed to load `project-onboarding-v3.mjs` at first use (synchronous `createRequire`, as in `governance-scope.mjs`): Read stayed RED, so those edits were reverted (no gain, nonzero risk) and the extension was reverted to the original tool list. No before/after latency is claimed: the Read/Bash module graph is unchanged.

The call path that needs the readiness answer on every call, and keeps the graph loaded:
- `lib/guard/lifecycle-gate.mjs:72` runs `requireProjectOnboardingReady` on every lifecycle-ready call (Read, Bash, Edit).
- `lib/project-onboarding-ready-gate.mjs:7-17` imports `project-onboarding-v3.mjs` statically and derives its constants from it at load (`PROJECT_ONBOARDING_CONTROLLING_NON_READY_STATUSES`, key lists); `lib/guard/constants.mjs:7`, `lib/guard/lifecycle-gate.mjs:4` and `lib/guard/powershell-dialect.mjs:18` import that gate; `lib/guard/denial-route.mjs:8` and the gate import `codex-onboarding-capabilities.mjs`.
Making Read/Bash light needs `project-onboarding-ready-gate.mjs` (and likely `guard/constants.mjs`) changed, i.e. a smaller inspect core or lazily derived constants: outside the write scope and a design decision. Follow-up, with the LAT-4 extension ready to re-enable once done.

## Not changed / not proven

- The record is still a self-sealed digest, not an authenticated one; moving it into the private tree (agent-write-refused as pipeline-owned state) is what narrows who can write it. A keyed digest was not added.
- Windows: the root hardening path is the shared helper's; no native-Windows run was made here.
- `harness/config/verify-case-completion-augmentations.v1.json` and `check-verify-case-completion.test.mjs` are unchanged: neither extended suite has an augmentation row or a VCR01 pin (checked by search). The full Verify was not run.

## Checks

Run in the slice clone with `scripts/clone-slice/test-in.mjs`, one suite at a time: see the report for the final counts of `pipeline-start-preflight.continuity-drift.test.mjs`, `pretool-dispatch-latency.test.mjs`, `guard-maintenance-window-kernel-closure.test.mjs`, `check-verify-case-completion.test.mjs`, `guard-lifecycle-ready.test.mjs` and this check file.
