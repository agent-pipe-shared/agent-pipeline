---
schema: pipeline.backlog-item.v1
id: pipeline.critic-cannot-complete-a-security-review-under-the-dispatch-budget-guard
type: defect
owner: pipeline
status: closed
created: 2026-10-05
source: "Live observation 2026-10-05 (Alfred session): perf and readiness Critic rounds went partial; ALFRED-BACKLOG-20261005 defect 1."
sprint: alfred
done_when: manual
closed_at: 2026-11-23
closure_repository: self
closure_commit: 8f606e3629d92c4ff8e0e1625b28a6efd13a244c
closure_evidence: plugins/pipeline-core/lib/pins/critic-cannot-complete-a-security-review-under-the-dispatch-budget-guard.test.mjs
---

# Critic cannot complete a security review under the dispatch-budget guard

## Description

The guard-dispatch-budget enforces a working cap of 12 tool uses for a Critic (min(base, maxTurns 30 - 5 - 10)), while `templates/prompts/critic-review.md` states a base cap of 24 (+5). Guard refusals, including read-scope false positives, consume the same budget (5 of 13 attempts in one round). The guard's closing lane admits only dispatch-record writes, `git add` and `git commit`, so the Critic's own notes write (CR-06-D durability duty) is refused. Net effect: a Critic cannot finish a security-class review and returns partial.

## Triggering situation

Perf Critic and readiness Critic rounds on 2026-10-05 ended partial with pass/fail withheld. Commits db17cafa4 (notice, Critic notes lane for Write/Edit, grant script) and 047e48efb (Critic maxTurns 30 to 40) fix part of it.

## Affected artifact

`plugins/pipeline-core/hooks/guard-dispatch-budget.mjs`, `plugins/pipeline-core/agents/critic.md`, `templates/prompts/critic-review.md`.

## Proposal

Remaining gap: a Bash-based notes write is not admitted in the closing lane; decide whether to admit a bounded form or document Write/Edit as the only route. Template and guard must state one number. Related read-scope false positives are tracked in `2026-10-03-claude-windows-guard-refuses-every-in-repo-read.md`; the source-vs-installed conflict introduced by the maxTurns change is `2026-10-05-source-agent-definition-change-locks-that-agent-until-install.md`. Verification: a Critic dispatch with a security-class diff completes and persists its notes.

## Evidence 2026-10-22 (the two budget-spending classes)

- counter-lock-busy: no longer a refusal. The guard waits (bounded, 3000 ms) for a live holder and admits and counts every
  parallel call exactly once; a wait that times out is refused under `DISPATCH-BUDGET-COUNTER-LOCK-TIMEOUT` with "this call
  was not counted". Owned by `plugins/pipeline-core/hooks/guard-dispatch-budget.test.mjs` (R7-11a..d, T3, T4): 127 cases,
  125 pass, 0 fail, 2 skip (the two win32-only cases), `node --test`, Linux host.
- rg/Glob/Grep read-scope: the Critic read shapes (native Read, Grep on an exact file, Glob with a pattern, Bash `rg` on a
  directory, Bash `cat`) are admitted by the real read-scope check and each costs exactly one budget call; pinned as E1 in
  `plugins/pipeline-core/lib/pins/critic-cannot-complete-a-security-review-under-the-dispatch-budget-guard.test.mjs`
  (8 cases, 8 pass, 0 fail, 0 skip). Native Grep on a directory is refused by PO decision 2026-10-16 (exact-file rule), and
  such a refusal still spends a call; the Bash `rg` route is the admitted equivalent.
- Not verified: the item's own verification line (a live Critic dispatch with a security-class diff completes and persists
  its notes) needs a real dispatch and is not producible by an agent test.

## Triage (filled in by the Elephant of the next Pipeline session)

- **Decision:** D123 (2026-10-22, PO tiles, `specs/sprint-alfred-epic/plans/po-decisions-2026-10-18.md` line 149): accepted for the notes route.
- **Rationale:** Write/Edit on the guard-allocated `critic-<agent-id>/critic-notes.md` is the one and only Critic notes route; no bounded Bash form is admitted.
- **Assignment (if accepted):**
- **Date:** 2026-10-23 (filled by the text sweep; the decision itself dates from 2026-10-22).

## Observed again 2026-10-05

Critic guard false positives consumed about 40 % of the Critic budget. The
observed classes: counter-lock-busy on parallel calls, rg/Glob/Grep refusals,
no write route for critic-notes.md, and no CSPRNG primitive available to the
Critic. Deferred from round 3 of the signed bundle (commit `866be2139`).

### Blocker analysis 2026-10-22

Read-only survey of the open clauses that the delivery remeasure assigned to native-host, verify-wsl, po-decision or po-signature (evidence: `specs/sprint-alfred-epic/evidence/blocker-analysis-2026-10-22/`). Status key: LINUX-RUN and WINDOWS-INTEROP-RUN are runs an agent can do from the WSL host; HOST-SESSION-NEEDED, PO-DECISION and PO-SIGNATURE are not agent work.

- **PO-DECISION** (decided: D123) — Confirm Write/Edit as the only Critic notes route (the pin encodes it) and triage the item
  Question: is Write/Edit on the guard-allocated critic-<agent-id>/critic-notes.md the one and only Critic notes route, with no bounded Bash form? The Triage block is empty.
- **HOST-SESSION-NEEDED** — A live Critic dispatch with a security-class diff must complete and persist its notes on an installed host
  Needs a real Critic subagent turn (authenticated model) on an installed Claude host; observe that the review completes within budget and critic-notes.md exists under scratch/dispatch/critic-<agent-id>/. Item itself says this is not producible by an agent test.

## Reconciled 2026-10-23

Text sweep K54-BACKLOG-TEXT-SWEEP-1. Superseded sentences above, kept as history:

- The empty Triage block and the Blocker-analysis question "is Write/Edit ... the one and only Critic notes route, with
  no bounded Bash form? The Triage block is empty": decided by D123 (2026-10-22), which also orders the Triage fill;
  the Triage above now carries it. D65 / AC-141 (2026-10-20, same decisions file) already required Write/Edit to be
  documented as the only route and the template budget number to match the guard.
- The "no write route for critic-notes.md" class in "Observed again 2026-10-05" is answered by that decision: the route
  exists (Write/Edit on the allocated path), and a bounded Bash notes write is deliberately not admitted.

Still open, unchanged: the live Critic dispatch with a security-class diff on an installed host (host session) and the
"no CSPRNG primitive available to the Critic" class, which D123 does not address (see
`2026-10-06-critic-scratch-name-randomness-has-no-admitted-command`, merged elsewhere). The item stays open.
