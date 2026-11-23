---
schema: pipeline.backlog-item.v1
id: pipeline.parallel-work-in-one-checkout-is-unsafe
type: defect
owner: pipeline
status: open
created: 2026-10-04
source: "Live observation, W0-3 dispatches, Claude Code session on native Windows, 2026-10-04, feat/sprint-alfred, lifecycle implementing."
sprint: batman
done_when: manual
---

# Parallel work in one checkout is unsafe

## Observed again 2026-10-05

Defect 7 of the ALFRED-BACKLOG-20261005 set: once a commit cites a task id, `GUARD-DISPATCH-RECORD-COLLISION` refuses every further write to that dispatch record. This contradicts the goldfish template's "commit, then checkpoint/finalize the record" and leaves the record unable to receive its final state or report after the commit. Reproduction shape: dispatch a Goldfish, commit with a `Dispatch: <TASK_ID> (goldfish)` trailer, then write the dispatch record (log entry, outcome flip or report). Impact: the dispatcher must hand-finalize records or the Goldfish must write the final state before its last commit, which the template does not say consistently. Fix direction: admit record writes by the owning dispatch after its own commit (bound to the task id and the agent identity), or amend the template to a single ordering the guard actually admits; add a regression test for the commit-then-finalize sequence.

## Observed again 2026-10-05 (round 3b)

A restart does not stop background dispatches, and the dispatcher has no reliable liveness view. After a PO restart/resume the earlier BLR3 Goldfish kept running while its record still showed only `phase: start`; a re-dispatch (BLR3b) wrote the same backlog files concurrently and overwrote two of them. Fix direction: a liveness readback for open dispatch records (pid/heartbeat or runner task state) that the dispatch guard checks before admitting a second writer in the same checkout.

## Description

Three failure modes were observed during the W0-3 dispatches:

1. **Counter lock.** Parallel tool calls inside one dispatch make the
   dispatch-budget counter answer `DISPATCH-BUDGET-INPUT-INVALID
   (counter-lock-busy)` and leave it stuck for that dispatch ("repair through
   the trusted host path").
2. **Dispatch-record collision.** Two parallel edits of the dispatch's own
   record trip `GUARD-DISPATCH-RECORD-COLLISION` once the outcome flips to
   `committed-pending-report`, leaving an unrepairable record.
3. **Transient not-ready.** A second agent's Write is refused with
   `GUARD-LIFECYCLE-NOT-READY` (session readiness `partial`) while another
   agent commits, although `inspect --intent session` reports ready right
   afterwards (process review PF-8: the preflight and guard readiness intents
   differ).

Parallel dispatch in one checkout is effectively unsafe today.

## Triggering situation

W0-3 dispatches, 2026-10-04.

## Affected artifact

The dispatch-budget counter and its lock; the dispatch-record collision guard
(`GUARD-DISPATCH-RECORD-COLLISION`); the lifecycle readiness evaluation in
`plugins/pipeline-core/hooks/guard-lifecycle-ready.mjs`.

## Proposal

- Make the counter lock wait or retry briefly and recover on its own instead
  of sticking; serialise counter updates per dispatch.
- Make dispatch-record updates atomic and repairable, so a collision never
  leaves an unrepairable record.
- Use one readiness definition for preflight and guard, and never report
  `partial` for the duration of another agent's commit.
- Until then, document that exactly one committing agent and one tool call at
  a time is the supported mode in a shared checkout.

## Observed 2026-10-18: AGY greenfield ran disjoint packages serially (improvement 5.2)

Source: PO-supplied forensic analysis of the Antigravity greenfield run on WSL
(`scratch/pipeline-analyse-greenfield_agy_20261026.md`, improvement 5),
installed `pipeline-core` 0.6.2.

- Every work package ran serially in the one checkout, although the architecture map gave
  WP-1A, WP-1B and WP-2A disjoint file sets. The PO asked why nothing ran in parallel.
- Re-check against 0.7.0 (2026-10-18): `antigravity-native-dispatch-prepare.mjs` has no
  worktree mode. Its reference keeps the existing Workflow/worktree route as the only
  parallel path. That route does not exist on Antigravity.

Added acceptance (post-0.7.0 unless the PO pulls it in): AGY native dispatch prepares
disjoint packages for parallel execution in isolated worktrees, under the
single-committer rule above.

## Observed 2026-10-20: a Critic cannot run beside a Goldfish in one checkout (PF-57)

Source: PO report after handover 03, findings PF-57 (2) and the PF-55 addendum, installed
`pipeline-core` `0.7.0+claude.20261020064459.a8ddf85`. The PO calls it critical and puts it into
the next candidate (D62).

- `critic-dispatch-preflight` requires fresh Verify evidence bound to the exact candidate commit
  and tree (`CDP-EVIDENCE-REQUIRED`). `verify-evidence-producer` produces it only for the current
  checkout, and a full Verify run there collides with a running Goldfish's writes. So a Critic
  review and a Goldfish cannot run in parallel on a shared checkout.
- PF-55 addendum: a single dispatch on the new build leaves the session-authority registry clean
  (`lock: absent`, `read: readable`); the parallel case is not yet checked.

Added acceptance (0.7.0, D62):

- `verify-evidence-producer` can produce Critic evidence for a named earlier commit without
  touching the shared checkout (for example in a temporary worktree it creates and removes), and
  the preflight accepts that evidence for that commit.
- A pin runs the producer for an older commit while the checkout has uncommitted changes, and the
  checkout's bytes are unchanged afterwards.
- The session-authority registry stays readable with no orphaned lock after a Critic and a
  Goldfish dispatch ran in parallel; a pin or a recorded live run shows it.

## Triage (filled in by the Elephant of the next Pipeline session)

- **Decision:** D25 (PO, 2026-10-18): in scope for 0.7.0, both serial packages and restart liveness are built; D62 (PO, 2026-10-20): PF-57 (2) and the parallel case of the PF-55 addendum folded into this item (AC-224); D110 (PO, 2026-10-22): the liveness signal is PID plus process start time; D63 (PO, 2026-10-20): the AGY parallel-worktree part leaves 0.7.0. Recorded at the 2026-10-23 text sweep.
- **Rationale:** the guard-side liveness check, the Critic evidence for an earlier commit and the registry-clean pins are built; only the host-session proof and the AGY worktree route remain.
- **Assignment (if accepted):** live parallel Critic plus Goldfish run on an installed host (host session); AGY isolated-worktree preparation after 0.7.0 (D63).
- **Date:** 2026-10-23

### Blocker analysis 2026-10-22

Read-only survey of the open clauses that the delivery remeasure assigned to native-host, verify-wsl, po-decision or po-signature (evidence: `specs/sprint-alfred-epic/evidence/blocker-analysis-2026-10-22/`). Status key: LINUX-RUN and WINDOWS-INTEROP-RUN are runs an agent can do from the WSL host; HOST-SESSION-NEEDED, PO-DECISION and PO-SIGNATURE are not agent work.

- **PO-SIGNATURE** — Implement the liveness readback for open dispatch records that the guard checks before admitting a second writer
  The readback is delivered and pinned (lib/dispatch-record-liveness.test.mjs, D110: PID plus process start identity); wiring it into the guard-dispatch hook is a protected plugin source change that the PO applies and commits as human operator at the sitting (pin comment at lines 693-694).
- **NOT-BLOCKED** — Add a pin that the producer runs for an older commit with a dirty checkout and leaves the checkout bytes unchanged, and one that the session-authority registry stays clean after a parallel Critic and Goldfish
  Both exist in lib/pins/parallel-work-in-one-checkout-is-unsafe.test.mjs: PARWORK-M4a (older commit, dirty checkout, registry untouched) and PARWORK-M5a (registry clean, no orphan lock); they skip only on win32 and run on Linux.
- **DEFERRED** — Decide whether AGY isolated-worktree parallel preparation is pulled into 0.7.0 or stays post-0.7.0
  Decided: PO decision D63 lists AC-224's AGY parallel worktrees among the deferrals past 0.7.0.
- **HOST-SESSION-NEEDED** — A live parallel Critic plus Goldfish run on an installed host (and AGY worktree route if pulled in)
  Needs real Critic and Goldfish dispatches (model turns) in an installed Claude or Codex session, then reading the session-authority registry (lock absent, read readable); the AGY worktree route is deferred (D63).

## Reconciled 2026-10-23

Text sweep K59-BACKLOG-TEXT-SWEEP-3. Superseded sentences above, kept as history:

- "Observed again 2026-10-05 (round 3b)" fix direction ("a liveness readback for open dispatch records ... that the
  dispatch guard checks before admitting a second writer") and the Blocker analysis PO-SIGNATURE bullet ("wiring it into
  the guard-dispatch hook is a protected plugin source change that the PO applies and commits ... at the sitting"):
  the wiring is committed. Commit `1cbd22393` (`feat(guard): refuse a second writer while an open dispatch record's owner
  is alive`, PO decision D110) makes `plugins/pipeline-core/hooks/guard-dispatch.mjs` consult the liveness readback
  (PID plus process start identity): an alive owner refuses with the record, its owner and a runnable repair, a gone
  owner never blocks, an unjudgeable one admits with an advisory, and the dispatch's own record and worktree-isolated
  dispatches are not held against it. Kernel list and threat model were extended in the same commit. The pin cases
  PARWORK-M6a to PARWORK-M6f in `plugins/pipeline-core/lib/pins/parallel-work-in-one-checkout-is-unsafe.test.mjs` cover
  control, alive, gone, unjudgeable, same-dispatch and isolated; the cases were located, not re-run, in this sweep.
- Blocker analysis NOT-BLOCKED bullet (producer for an older commit, registry clean after parallel Critic and Goldfish):
  unchanged and correct, PARWORK-M4a and PARWORK-M5a exist in the same pin file and skip only on win32.
- The Triage block above had empty fields; they were filled from D25, D62, D63 and D110 (text not rewritten).
- Still open and not agent work: the live parallel Critic plus Goldfish run on an installed host and PO acceptance; AGY
  isolated-worktree preparation is outside 0.7.0 (D63). The status stays `open`.

## Triage 2026-10-23 (PO decision)

The Antigravity isolated-worktree preparation stays outside this item's acceptance (D63, deferred past 0.7.0); it is a 0.7.x follow-up. For 0.7.0 the item is accepted on Claude and Codex. Open acceptance run: a live parallel Critic plus Goldfish run on an installed host, then reading the session-authority registry (owner native-host).

Source: PO decision tiles of 2026-10-23, batch 11 (`specs/sprint-alfred-epic/plans/po-decisions-2026-10-23-tiles.md`).

## Triage

- **Decision:** deferred — post-0.7.0 (moved to `sprint: batman` at Sprint Alfred pre-release closure).
- **Date:** 2026-11-23
