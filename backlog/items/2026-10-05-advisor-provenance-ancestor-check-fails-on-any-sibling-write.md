---
schema: pipeline.backlog-item.v1
id: pipeline.advisor-provenance-ancestor-check-fails-on-any-sibling-write
type: defect
owner: pipeline
status: closed
created: 2026-10-05
source: "Observed live under parallel agents, Alfred session, 2026-10-05; diagnosis specs/sprint-alfred-epic/evidence/verify-2026-10-05/flap3-devplan-diagnosis.md."
sprint: alfred
done_when: manual
closed_at: 2026-11-23
closure_repository: self
closure_commit: d11a0b2665159186bdd71c2f96a689d262afc084
closure_evidence: plugins/pipeline-core/lib/pins/advisor-provenance-ancestor-check-fails-on-any-sibling-write.test.mjs
---

# The advisor provenance ancestor check fails on any sibling write

## Description

`readAdvisorPhysicalBytes` in `plugins/pipeline-core/lib/design-advisor-provenance.mjs`
re-checks every ancestor directory up to the repository root after the read and
compares `mtimeNs`, `size` and `nlink`. Any file created or deleted next to an
ancestor (for example a parallel agent writing `evidence/dispatch-record-*.json`)
changes those values and throws `DAP-PHYSICAL-PARENT-DRIFT`.
`design-workflow-package-v2.mjs` relabels it `DWP2-PHYSICAL-OR-GIT`, and the
dev-plan guard refuses the call as `DAA-DWP2-PHYSICAL-OR-GIT`. Stress probe on
native Windows: 10.2 % of reads failed with one sibling write per 5 ms.

Commit `92b4e15ce` added a bounded retry (3 attempts) for that exact code, which
cut the rate to 1.5 % but does not remove the class. Sustained churn still fails.
On POSIX, a sibling subdirectory also changes a directory's `nlink`, so the
predicate is more fragile there.

## Triggering situation

Six or more concurrent agents in one checkout. Writes were refused intermittently
by the dev-plan gate, and an agent that did not know the flap stopped its dispatch
as "missing access".

## Affected artifact

`plugins/pipeline-core/lib/design-advisor-provenance.mjs` (ancestor identity
predicate) and `plugins/pipeline-core/lib/design-workflow-package-v2.mjs:142`
(catch-all that discards the cause).

## Proposal

Narrow the ancestor identity to `dev`/`ino`/`mode` plus the existing realpath,
`isDirectory` and not-symlink checks. Those values detect a swapped or replaced
ancestor, which is the threat the check exists for. Drop `mtimeNs`/`size`/`nlink`
for ancestors. This is a security-predicate change and needs a PO decision and an
architecture/security Critic. Separately, keep the original cause as a
non-authoritative `cause` field instead of discarding it at
`design-workflow-package-v2.mjs:142`.

## Triage (filled in by the Elephant of the next Pipeline session)

- **Decision:** D65 / AC-104 (2026-10-20, `specs/sprint-alfred-epic/plans/po-decisions-2026-10-18.md`): accepted.
- **Rationale:** the ancestor identity narrows to `dev`/`ino`/`mode` plus the realpath, directory and not-symlink checks, with the original cause kept as a non-authoritative field and a security read in the Critic batch.
- **Assignment (if accepted):**
- **Date:** 2026-10-23 (filled by the text sweep; the decision itself dates from 2026-10-20).

### Blocker analysis 2026-10-22

Read-only survey of the open clauses that the delivery remeasure assigned to native-host, verify-wsl, po-decision or po-signature (evidence: `specs/sprint-alfred-epic/evidence/blocker-analysis-2026-10-22/`). Status key: LINUX-RUN and WINDOWS-INTEROP-RUN are runs an agent can do from the WSL host; HOST-SESSION-NEEDED, PO-DECISION and PO-SIGNATURE are not agent work.

- **NOT-BLOCKED** — PO decision on the security-predicate change (drop mtimeNs/size/nlink for ancestors) is missing
  The decision exists: D65 (2026-10-20, specs/sprint-alfred-epic/plans/po-decisions-2026-10-18.md line 92, AC-104) narrows the ancestor identity to dev/ino/mode plus realpath/directory/not-symlink checks, keeps the original cause as a non-authoritative cause field, and requires a security read in the Critic batch. The item's empty Triage block is stale; the remaining work is agent implementation plus a Critic security read.

## Reconciled 2026-10-23

Text sweep K54-BACKLOG-TEXT-SWEEP-1. Superseded sentences above, kept as history:

- Description, "compares `mtimeNs`, `size` and `nlink`" for every ancestor: true only for the target file now.
  `readAdvisorPhysicalBytes` re-checks ancestors with `parentIdentity` (`dev`, `ino`, `mode`) plus the realpath,
  directory and not-symlink checks; the full `identity` (with `nlink`/`size`/`mtimeNs`) applies to the file itself.
  Source: `plugins/pipeline-core/lib/design-advisor-provenance.mjs` lines 13-15 and 39 (landed in the checkpoint
  commit `d02409a8a`, after the bounded retry `92b4e15ce`).
- Pin evidence: `plugins/pipeline-core/lib/pins/advisor-provenance-ancestor-check-fails-on-any-sibling-write.test.mjs`
  covers sibling file/subdirectory create and delete in every ancestor, symlinked or replaced ancestors still refused,
  and the non-authoritative original cause kept under the `DWP2-PHYSICAL-OR-GIT` relabel. (Not re-run by this sweep.)
- The empty Triage block and the Blocker-analysis claim that implementation is still to do: the Triage now carries D65 /
  AC-104. What remains is the Critic security read that D65 requires and PO acceptance, not agent implementation.
