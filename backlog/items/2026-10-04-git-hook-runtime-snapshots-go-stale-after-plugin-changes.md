---
schema: pipeline.backlog-item.v1
id: pipeline.git-hook-runtime-snapshots-go-stale-after-plugin-changes
type: defect
owner: pipeline
status: closed
created: 2026-10-04
source: "Live observation, Claude Code session on native Windows, 2026-10-04, feat/sprint-alfred, lifecycle implementing (first commits after set-phase)."
sprint: alfred
done_when: manual
closed_at: 2026-11-23
closure_repository: self
closure_commit: 4ea7a86b7fc257621a006f0d4b379baae6784d68
closure_evidence: plugins/pipeline-core/lib/pins/git-hook-runtime-snapshots-go-stale-after-plugin-changes.test.mjs
---

# Git hook runtime snapshots go stale after plugin changes, and a read from the installed plugin is refused as a cross-repo write

## Description

**Stale hook snapshots.** The commit-msg and pre-commit hooks do not run the
installed plugin. Their installers copy a runtime snapshot of the plugin
(`lib/`, `hooks/`, `scripts/`) into `.git/agent-pipeline/<hook>/runtime-<sha>/`
and the hook imports only that snapshot. After operator hotfixes were applied
to the installed plugin, the snapshot still carried the pre-hotfix
`lib/design-advisor-course-store.mjs` (sha256 equal to the unpatched source).
In `implementing`, every staged path, including `backlog/items/*`, was then
refused at commit time with `GUARD-DEVPLAN-LIFECYCLE`, while the PreToolUse
guard (running the installed, hotfixed plugin) admitted the same writes. Two
copies of the same policy disagreed. Nothing reported the drift; the
installers' `--plan-install` only showed `ready-to-upgrade` when asked. The
upgrade (`--install`) is a PO act, because it rewrites Git hooks.

**Cross-repo misclassification.** `cp <installed plugin>/hooks/x.mjs
plugins/pipeline-core/hooks/x.mjs` was refused with
`GUARD-CROSS-REPO-MUTATION`, although the installed path is only the read
source and the write target is inside the project root.

## Triggering situation

First Goldfish commits after `set-phase --phase implementation` (W0-0 and the
W0-3a hotfix port), 2026-10-04.

## Affected artifact

`plugins/pipeline-core/scripts/commit-msg-hook-install.mjs`,
`plugins/pipeline-core/scripts/pre-commit-hook-install.mjs` (snapshot
lifecycle); the shell write-target extraction in
`plugins/pipeline-core/hooks/guard-lifecycle-ready.mjs` (cp source operand).

## Proposal

- Bind each hook snapshot to the installed plugin identity and report a
  typed `HOOK-SNAPSHOT-STALE` diagnostic in preflight and in the commit
  refusal, naming the one refresh command. Refresh snapshots as part of the
  sanctioned plugin install/refresh flow, so a PO plugin update never leaves
  stale hooks behind.
- Classify only the destination operand of `cp`/`install` as the write
  target; a source outside the root is a read (subject to the read policy).
  `mv` also counts its sources as written, because it removes them (Critic
  C6g1 F1): an outside `mv` source is a cross-repository mutation, not a read.
- Fixtures on win32 and POSIX, consumer layout included.

## Triage (filled in by the Elephant of the next Pipeline session)

- **Decision:**
- **Rationale:**
- **Assignment (if accepted):**
- **Date:**

### Blocker analysis 2026-10-22

Read-only survey of the open clauses that the delivery remeasure assigned to native-host, verify-wsl, po-decision or po-signature (evidence: `specs/sprint-alfred-epic/evidence/blocker-analysis-2026-10-22/`). Status key: LINUX-RUN and WINDOWS-INTEROP-RUN are runs an agent can do from the WSL host; HOST-SESSION-NEEDED, PO-DECISION and PO-SIGNATURE are not agent work.

- **WINDOWS-INTEROP-RUN** — Counted run was POSIX only; run the win32 fixtures and a real plugin update refresh on native Windows
  Run plugins/pipeline-core/lib/pins/git-hook-runtime-snapshots-go-stale-after-plugin-changes.test.mjs natively on a Windows-drive clone (its P4 fixtures target win32; installed-hook commits take 10-60 s each, so expect tens of minutes). A genuine Claude Code plugin update refresh is a PO install act (hook upgrade rewrites Git hooks) and stays with the host checklist.
