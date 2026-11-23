---
schema: pipeline.backlog-item.v1
id: pipeline.git-hook-runtime-snapshot-omits-protected-baseline-catalog
type: defect
owner: pipeline
status: closed
done_when: manual
created: 2026-09-29
sprint: alfred
tracking: "0.7 local candidate remediation — shipped hook runtime dependency closure"
source: "Original four-shard onboarding qualification and bounded runtime snapshot import-path diagnosis."
closed_at: 2026-11-23
closure_repository: self
closure_commit: 16ea61d9316994cb931ae771ad50a311f691aa98
closure_evidence: specs/sprint-alfred-epic/evidence/delivery-status-current.md
---

# Git-hook runtime snapshot omits its protected-baseline catalog

The hook installer publishes a private, digest-bound runtime snapshot and
points the installed implementation at its `lib/` directory. Snapshot
enumeration includes only `lib`, `hooks`, `scripts`, `config` and `schemas`.
It omits the plugin-root `protected-baseline.json` that the copied baseline
loader resolves relative to its own module.

Consequently the original onboarding handover callback fails its commit with
`PB-BASELINE-UNAVAILABLE` for `architecture/adoption-state.json`. The catalog
is absent from the snapshot by construction. The separate proposed loader
fix for optional idle close history does not restore this omitted data.

## Evidence and limits

- Prepared complete original onboarding attempt: 149 passed, one failed,
  34 unobserved at the original 900-second limit; not a complete or Source PASS.
- Frozen result:
  `scratch/0.7-onboarding-fixture-source-failure-repair-20260929/prepared-184-proposal/manifest.json`,
  SHA `899998a367bcf039ab3c75ec625d45d5be35749808a5ff4051a169b0a8df745e`.
- Bounded static diagnosis:
  `scratch/0.7-onboarding-fixture-source-failure-repair-20260929/prepared-184-proposal/static-diagnosis.json`,
  SHA `3a28c48a5fabf947fe4cd598f37d421437564b0f69b7a3d17c203473c8676f8d`.
- The proposed loader alone was overlaid read-only; the actual Source loader
  stayed unchanged. No snapshot correction or successful handover is claimed.
- The merged timeout output cannot establish which internal operation stalled
  the remaining callbacks. This catalog defect does not explain all 34 missing
  outcomes.

## Required correction

Include the exact public root catalog in the existing inventory/hash/copy and
physical verification contract. Use a narrow named allowlist, preserving
budgets, ownership and refusal of aliases, tampering and unsafe paths. Do not
copy arbitrary plugin-root files or introduce an invented permissive catalog.
Missing required catalog data must produce a useful failure rather than a
successfully published runtime that cannot perform its guard checks.

## Acceptance criteria

- An installed runtime snapshot contains the exact intended catalog and its
  digest; the copied loader resolves that snapshot-local catalog.
- The original onboarding handover commit succeeds after all relevant actual
  Source corrections and remains bound to an honest completion result.
- Missing, changed or aliased catalog content remains refused under the
  existing physical/inventory integrity controls.
- Original hook, install/removal, protected-path refusal and onboarding
  assertions remain intact; no fixture hides a missing shipped dependency.
- The final source dependency/registration closure and candidate-bound checks
  include the corrected snapshot producer and its regression coverage.

## Intake status

Confirmed defect; the snapshot and admission corrections are delivered in Source.
The original hook suite passes 55/55 with explicit fixture enrollment and its
inactive-repository control retained. Delivery manifest SHA
`2717d61b6505f337eaeca2b8012f26a4b4ea70dcdfe969f4371e6df537f408ac`;
three-path Source lineage SHA
`66142bbe06436a066651ac1701d262e68a9b3786916ad9598d2939033654f5f7`.
The full original184 onboarding suite and final candidate qualification remain
pending. The earlier prepared-run statements above are historical. This item is not
committed or registered yet because the current product commit is held at the
normal protected-path backstop. Do not mark it closed from the static diagnosis
or an isolated snapshot test.

## Counted runs 2026-10-22 (Linux/WSL2, commit `f3a9f02cb`, one suite at a time)

- `lib/project-onboarding-v3.test.mjs` (the sharded ORIGINAL184 harness): 216 cases across 2 sequential chunks of 6
  shards, 0 shards failed, 216 PASS lines and 0 fail, skip, cancel or timeout outcomes; wrapper duration 467 s (the
  earlier prepared attempt stopped at 900 s with 149 passed, 1 failed, 34 unobserved). The onboarding handover cases
  `the public onboarding handover is executable for every runner with baseline-only and configured verify`
  (codex, antigravity, claude) all PASS: the handover commit runs through the installed hook and the snapshot-local
  protected-baseline catalog.
- `lib/git-hook-runtime-snapshot.test.mjs`: 8 cases, 8 pass, 0 fail, 0 skip (exact catalog and digest in the snapshot;
  missing, changed, removed, symlinked and hard-linked catalog refused; no other root file copied).
- `scripts/pre-commit-hook-install.test.mjs` (the original hook suite): 59 cases, 59 pass, 0 fail, 0 skip (55/55 at the
  time of the Intake status above).

Still open and not agent work: Full Verify and the candidate-bound closure checks on the Linux/WSL host, the independent
Critic review, and PO acceptance. The item status stays `open`.

## Triage

- **Decision:** fixed in source — closes after the 0.7.0 candidate host checklist (status stays `open` until then).
- **Rationale:** commit(s) `26fef9e7d`, host run needed.
- **Assignment (if accepted):** sprint-alfred-epic close-out batch.
- **Date:** 2026-10-08.

### Blocker analysis 2026-10-22

Read-only survey of the open clauses that the delivery remeasure assigned to native-host, verify-wsl, po-decision or po-signature (evidence: `specs/sprint-alfred-epic/evidence/blocker-analysis-2026-10-22/`). Status key: LINUX-RUN and WINDOWS-INTEROP-RUN are runs an agent can do from the WSL host; HOST-SESSION-NEEDED, PO-DECISION and PO-SIGNATURE are not agent work.

- **NOT-BLOCKED** — Counted Linux/WSL run of the onboarding suite
  Already done: item section 'Counted runs 2026-10-22' records project-onboarding-v3.test.mjs 216 PASS / 0 fail in 467 s, git-hook-runtime-snapshot.test.mjs 8/8 and pre-commit-hook-install.test.mjs 59/59 on Linux/WSL2 at f3a9f02cb. Remaining item work (Full Verify, Critic, PO acceptance) is outside this clause.

## Reconciled 2026-10-23

Text sweep K59-BACKLOG-TEXT-SWEEP-3. Superseded sentences above, kept as history:

- "Intake status": "The full original184 onboarding suite and final candidate qualification remain pending": the suite
  part is superseded by the section "Counted runs 2026-10-22" (216 PASS, 0 fail, skip, cancel or timeout; the earlier
  149-passed attempt stopped at 900 s). Final candidate qualification (Full Verify and the candidate-bound closure checks)
  is still pending.
- "Intake status": "This item is not committed or registered yet because the current product commit is held at the
  normal protected-path backstop": the correction is committed. Commit `26fef9e7d` (`feat(pipeline): integrate 0.7
  greenfield remediation`) carries the snapshot producer and admission changes
  (`plugins/pipeline-core/lib/git-hook-runtime-snapshot.mjs`, `lib/git-hook-snapshot-admission.mjs`,
  `scripts/pre-commit-hook-install.mjs` and its test), and the Triage rationale below already cites it.
- "The original hook suite passes 55/55": 59/59 in the counted run; the 55/55 figure is the count at intake time.
- Still open and not agent work: Full Verify and the candidate-bound closure checks on the host, the independent Critic
  read, and PO acceptance. The status stays `open`; the Triage block is already filled (2026-10-08).
