# C68 bundle file map (read-only scout, 2026-11-27)

Where each item of `build-plan.md` D1 to D9 lands. All paths are under `plugins/pipeline-core/` unless they start with `harness/`.
"Not traced" means the scout did not find the deciding line; the Goldfish has to find it.

## D1 Close, signatures, PO acts

- **SIG:** `scripts/close-coordinator-support.mjs:323-361` (`assertCriticIndependenceForClose`, `criticFallbackAckAtClose` :357, `CLOSE-CRITIC-CALLER-AUTHORED` :361); `lib/design-approval-binding.mjs:68,257,368`; `scripts/pipeline-state-c34-13.mjs:793-845` (`criticFallbackAckForPresentation`, `probeCriticRoute`); `scripts/finish-feature.mjs:456,662`; binding in `lib/close-acceptance-record.mjs`; kind in `lib/critic-acknowledgement.mjs:14`. Tests: `scripts/close-coordinator-audit-lifecycle.test.mjs`, `scripts/finish-feature.test.mjs`, `scripts/close-path-e2e.test.mjs`, `lib/design-approval-binding.test.mjs`, `lib/critical-action-approval-card.test.mjs`.
- **A7:** `hooks/antigravity-pretool-guard.mjs:165-166` (a Source return is issued only when `Recipient === attributed.parentConversationId`); `lib/critic-source-return.mjs:290`; `scripts/session-critic-finalizer-cli-support.mjs:230-231` (no record becomes `caller-authored-fallback`). Tests: `hooks/antigravity-pretool-guard.test.mjs`, `scripts/session-critic-finalizer.test.mjs`.
- **R4:** `scripts/pipeline-state-c34-12.mjs:120-128` (`approve-spec-addendum` requires `--by`); `scripts/pipeline-state.mjs:598`; `scripts/pipeline-state-c34-1.mjs:228` (verb registry). Tests: `scripts/critical-action-signature-round-trip.test.mjs`, `lib/pins/three-runner-happy-path-with-two-po-approvals.test.mjs`.
- **R14:** `lib/guard/po-commands.mjs:247-278` (`GUARD-PROOF-WAIT-COMMAND-NOT-SHOWN`); `lib/signed-proof-wait.mjs:100-186`; `scripts/proof-wait.mjs`; `scripts/push-init.mjs:713`.
- **A17:** `lib/signed-proof-wait.mjs:128,152,160` (`afterSigning`); `scripts/push-prepare.mjs:791-802`; `scripts/pipeline-state-c34-6.mjs:199`.
- **X2:** `scripts/po-human-approval-part-1.mjs:726-733` (stored `operatorLabel`); `lib/machine-plane.mjs:38,172`; `scripts/pipeline-state-c34-7.mjs:756`.
- **X4 part:** `scripts/pipeline-state-c34-12.mjs:99,168,241` (`CRITICAL-PROOF-REPLAY`); `scripts/pipeline-state-c34-11.mjs:381-385`; `scripts/pipeline-state-c34-15.mjs:421`.

## D2 Guards and shell grammar

- **R1:** `lib/commit-message-policy.mjs:105` (the stage-0 trailer is matched by text only); `hooks/guard-git.mjs`; `hooks/guard-el01-tripwire.mjs:180-181,615` (3 files / 60 lines); `lib/guard-devplan-policy.mjs:372`. There is no commit-time diff check today.
- **R7:**
  - `lib/guard/control-plane-script-scan.mjs:10` (`GUARD-CONTROLPLANE-WRITE`);
  - `hooks/git-dangerous-policy.mjs:221-283` (`GG-20`; `git config --get core.hooksPath` is admitted already, the failing spelling is not traced);
  - `lib/protected-test-paths.mjs:324` (`node -e` scan);
  - `scripts/verify-journal.mjs:517-519` (red excerpt).
- **A11:** `lib/guard/denial-route.mjs:214` (footer); `lib/guard/evaluate.mjs:618`; other guards carry their own copy of the footer. Which guard printed it for `cat .env` is not traced.
- **A15:** `lib/guard/devplan-shell-lane.mjs`, `lib/guard-devplan-policy.mjs:327`, `lib/protected-test-paths.mjs:175,529`. Not traced.
- **A16:** `lib/guard/read-scope.mjs:926-937` (962 lines); the file is written by `lib/main-session-route-attestation.mjs:31`. Not traced.
- **X13:** `hooks/guard-push-part-1.mjs:150,767` (`provenNonPushMarkerCandidate`).
- **consumer-safe-paths:** `scripts/prepare-dispatch.mjs:32,544` (names `harness/`); checked by `harness/scripts/check-consumer-safe-paths.mjs`.

## D3 Windows and onboarding

- **F2:** `lib/windows-private-state.mjs:573` (`hardenWindowsPrivateDirectory`); `lib/windows-authority-readiness.mjs:176-210`; `lib/native-goldfish-host-state-part-1.mjs`.
- **F3:** `scripts/critic-packet-preflight.mjs:143` (`core.longpaths` is set only in Critic checkouts); `lib/project-onboarding-v3-c34-5.mjs`; `lib/pipeline-start-preflight-observe-core.mjs:814` (969 lines).
- **F4:** `lib/pipeline-state-plan-approval-core.mjs:282,424-441` (`CVCT-ORIGINAL-APPROVAL-UNAVAILABLE`); `scripts/pipeline-state-c34-10.mjs:88-91` (`PO-ACK-CONTINUITY`).
- **A4:** `lib/windows-authority-readiness.mjs:44-68,117`; `scripts/onboarding-init.mjs:345`; `lib/project-onboarding-v3-c34-5.mjs:633-638`.
- **A12:** `templates/prompts/agent-obligations.md:63,84-86`; `skills/pipeline-start/references/onboarding-recovery.md:103`.
- **A20:** `lib/windows-owned-authority-backend.mjs:183,206` (`withTransientWinOpenRetry`); `scripts/finish-feature.mjs:629-630`.
- **S1b:**
  - `lib/onboarding-initial-answers-state.mjs:42`;
  - `lib/windows-authority-readiness.mjs:132-142`;
  - `scripts/codex-critic-actual-fixture.mjs:229`;
  - `hooks/guard-dispatch-budget.mjs:771`.

## D4 Critic lane

- **R3/A2:**
  - `lib/feature-package-registration.mjs:892,910` (946 lines);
  - `lib/critic-diagnostic-producer.mjs:47-53` (`CDI-DIRTY-CANDIDATE`);
  - `scripts/prepare-dispatch.mjs:201`;
  - `scripts/register-feature-package.mjs:127`;
  - `lib/critic-course-admission-support.mjs`.
- **F5:** `scripts/critic-dispatch-preflight.mjs:560-575` (`laterIds`; 964 lines).
- **F6:** `lib/critic-briefing-build.mjs:112-124,259` (the envelope omits `strippedDispatchPaths`); `lib/critic-split.mjs:166`; `lib/role-dispatch-preflight.mjs:185-202`.
- **S7b:** `lib/critic-course-admission-support.mjs:161-203` (v1 reader, skips non-`candidate-evidence` at :181).
- **A18:** `lib/critic-briefing-build.mjs`, `lib/role-dispatch-preflight.mjs:61,185`.
- **X10:** `scripts/session-critic-finalizer.mjs:384` (`SCF-PRELAUNCH-ADMISSION`).

## D5 Dispatch and landing

- **R2/X5:**
  - `scripts/goldfish-host-commit-recover.mjs:346` (`GHCR-OTHER-GOLDFISH-RUNNING`);
  - `lib/agy-host-commit-admission.mjs:240` (`AGY-HOST-COMMIT-PATH-MISMATCH`);
  - `lib/native-goldfish-host-state-part-2.mjs:137`;
  - `scripts/wait-host-commit.mjs:91-92`;
  - `lib/native-goldfish-host-finalizer.mjs:260`.
- **A3:** `scripts/dispatch-briefing-support-2.mjs:561-569` (`DBG-RULESET-LOCK-HELD`); `scripts/prepare-dispatch.mjs:113`.
- **A1:** `scripts/prepare-dispatch.mjs:113,183-187`.
- **X8:** `lib/goldfish-commit-command-flow.mjs`; `lib/commit-message-policy.mjs:272`.
- **X9:** `hooks/codex-pretool-guard.mjs:463`.
- **A19:** `lib/dispatch-briefing-build.mjs:615,713`; `templates/prompts/goldfish-task.md:24`.
- **A21/X15:** `lib/dispatch-briefing-build.mjs:540-553`; `lib/native-goldfish-host-return.mjs:128-174`; `lib/native-goldfish-host-finalizer.mjs:495-526`.
- **R13:** `scripts/pipeline-state-c34-13.mjs:401`; `scripts/dispatch-briefing-support-2.mjs:28-184`.

## D6 Security, Verify and measurement

- **VEP:**
  - `scripts/verify-evidence-producer.mjs:206-214,448,557,565,585,669`;
  - `scripts/security-close-check.mjs:35`;
  - `scripts/security-scan.mjs:560-577`;
  - `lib/project-onboarding-v3-c34-1.mjs:110`.
- **A9:** `scripts/finish-feature.mjs:754,813`; `lib/gitleaks-core.mjs:531-544`; `lib/dispatch-briefing-build.mjs:739`.
- **A14/X7 part:** `scripts/security-adapters/semgrep.mjs:112`; `scripts/security-scan.mjs`; `lib/security-completeness-gate.mjs`.
- **R11:** `scripts/gitleaks-repair-ignore.mjs:289,322`.
- **R10:** `scripts/audit-index.mjs:163` (collect needs an active feature); `lib/audit-bundle.mjs`.
- **R9/A8:** `lib/usage-ledger-core.mjs:182-194,346-363,542-553`.

## D7 Codex/WSL Critic isolation

- **X1:**
  - `scripts/codex-sandbox-preflight.mjs:26,318` (`child-stdio-error`);
  - `lib/codex-sandbox-compatibility.mjs:52`;
  - `lib/codex-critic-launch-route.mjs`;
  - `scripts/codex-critic-host*.mjs`;
  - `lib/critic-route-assurance.mjs:38-99`.
- **X4:** `lib/critic-route-assurance.mjs:120` (`probeCriticRoute`); `scripts/pipeline-state-c34-13.mjs:798-801` (probe only at present-plan); `lib/pipeline-start-preflight-observe-core.mjs`.

## D8 Design, intake and readiness

- **R5:** `scripts/pipeline-state-c34-13.mjs:809-853` (present-plan); `scripts/architecture-boundary-check.mjs:31,868` (`--preview-prd`).
- **R6/A10/X11:**
  - `lib/push-threat-model-gate.mjs:43-55`;
  - `lib/push-threat-model-materialize.mjs:9`;
  - `scripts/pipeline-state-c34-15.mjs:691-712`;
  - `lib/project-onboarding-v3-c34-4.mjs:723`.
- **X3:** `agents/readiness-reviewer.md:143-145`; `skills/pipeline-start/references/intake-generate-design.md` (doc only).
- **A24:** `skills/pipeline-start/references/intake-generate-design.md:94` (doc only).
- **R12:** `roles/elephant.md`, `templates/prompts/kickoff-new-project.md`. Not traced.
- **A13:** `scripts/architecture-fitness.mjs:122-138`; `lib/architecture-fitness-core.mjs:100-138`.

## D9 Roles

- **A5:**
  - `hooks/guard-dispatch-host-support.mjs:194` (`DISPATCH-WRITE-CARRIER-REQUIRED`);
  - `hooks/guard-dispatch.mjs`;
  - `lib/dispatch-policy.mjs`;
  - `lib/runtime-projection-v3.mjs` (988 lines);
  - `lib/antigravity-native-dispatch-coordinator.mjs`;
  - a new `agents/browser-verifier.md`.
- **T20:** `lib/dispatch-briefing-build.mjs:540-553`; `lib/native-goldfish-host-finalizer.mjs:495-526`; `skills/critic-review/references/critic-protocol.md:143`.

## Shared files (decide the wave)

| File | Bundles |
| --- | --- |
| `scripts/prepare-dispatch.mjs` | D2, D4, D5 |
| `scripts/pipeline-state-c34-13.mjs` | D1, D5, D8 |
| `scripts/pipeline-state-c34-15.mjs` | D1, D8 |
| `scripts/push-init.mjs` | D1, D8 |
| `scripts/finish-feature.mjs` | D1, D3, D6 |
| `scripts/session-critic-finalizer.mjs` | D1, D4 |
| `lib/critic-route-assurance.mjs` | D1, D7 |
| `lib/pipeline-start-preflight-observe-core.mjs` | D3, D7 |
| `lib/project-onboarding-v3-c34-5.mjs` | D3, D8 |
| `hooks/guard-el01-tripwire.mjs` | D2, D8 |
| `lib/commit-message-policy.mjs` | D2, D5 |
| `hooks/guard-git.mjs` | D2, D5 |
| `lib/dispatch-briefing-build.mjs` | D5, D9 |
| `lib/native-goldfish-host-finalizer.mjs` | D5, D9 |
| `templates/prompts/agent-obligations.md` | D3, D5 |

## Near the 1000-line bound

Over 900 lines:

| File | Lines |
| --- | --- |
| `lib/runtime-projection-v3.mjs` | 988 |
| `pipeline-state.mjs` | 973 |
| `lib/pipeline-start-preflight-observe-core.mjs` | 969 |
| `scripts/critic-dispatch-preflight.mjs` | 964 |
| `lib/guard/read-scope.mjs` | 962 |
| `lib/feature-package-registration.mjs` | 946 |
| `pipeline-state-c34-13.mjs` | 944 |
| `pipeline-state-c34-6.mjs` | 933 |
| `architecture-boundary-check.mjs` | 925 |
| `antigravity-pretool-guard.mjs` | 918 |
| `guard-dispatch.mjs` | 916 |
| `session-critic-finalizer.mjs` | 914 |
| `pipeline-state-c34-10.mjs` | 908 |
| `guard-devplan-policy.mjs` | 902 |

Close to 900:

| File | Lines |
| --- | --- |
| `guard-git.mjs` | 899 |
| `finish-feature.mjs` | 891 |
| `codex-pretool-guard.mjs` | 886 |
| `security-scan.mjs` | 880 |
| `native-goldfish-host-state-part-1.mjs` | 878 |
| `pipeline-state-c34-12.mjs` | 865 |
