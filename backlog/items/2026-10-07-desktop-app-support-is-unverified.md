---
schema: pipeline.backlog-item.v1
id: pipeline.desktop-app-support-is-unverified
type: defect
owner: pipeline
status: closed
created: 2026-10-07
source: "PO question 2026-10-07 evening; documentation research (code.claude.com/docs desktop, desktop-wsl, hooks)"
sprint: alfred
done_when: manual
due: 2026-10-20
closed_at: 2026-11-23
closure_repository: self
closure_commit: 19d64d4c949b48f21459aff30007917b1c54b92f
closure_evidence: plugins/pipeline-core/lib/pins/desktop-app-support-is-unverified.test.mjs
---

# Pipeline support in the Claude Desktop app is unverified

## Description

The PO asked whether the pipeline runs cleanly when a repository is opened in the Claude Desktop app. Documentation says
Desktop and CLI share `~/.claude/settings.json`, `~/.claude.json`, CLAUDE.md and `.mcp.json`, settings-defined hooks and
skills apply to both, user-scope plugins are available in local and SSH sessions, and background subagents run. It is
silent on plugin-supplied hooks/agents firing in Desktop, on a custom statusLine, on the `!` prefix, and on a TTY for hook
or user scripts. Desktop does not load PowerShell profiles (only user/system environment variables or settings `env`).
**Plugins are not available in Desktop WSL sessions**, so the pipeline's guards do not run there at all.

## Triggering situation

PO question, 2026-10-07 evening.

## Affected artifact

Pipeline bootstrap (`pipeline-start`), statusLine-based main-session model identity, PO command hand-over (`!`), signing
ceremony terminal requirement, onboarding docs.

## Proposal

Candidate acceptance check on a real host: open this repository in the Desktop app (Windows path), confirm the bootstrap
confirmation line, a guard denial of a forbidden command, a background Goldfish dispatch, and record what the statusLine
identity reports; document that Desktop WSL sessions carry no pipeline protection and must not be used for governed
repositories, and that PO commands run in the integrated or an external terminal. Owner: pipeline; due before the 0.7.0
release candidate.

## Triage (filled in by the Elephant of the next Pipeline session)

- **Decision:** accepted.
- **Rationale:** a runner surface the PO uses must be verified, and an unprotected surface must be named, not discovered.
- **Assignment (if accepted):** final host verification of the 0.7.0 candidate; docs slice for the WSL warning.
- **Date:** 2026-10-07

### Agent measurement of the docs slice (2026-10-22)

The docs slice is already delivered and pinned: `plugins/pipeline-core/lib/pins/desktop-app-support-is-unverified.test.mjs` has 15 cases
(10 pass, 0 fail, 5 skipped). The maintained runner-support doc states that Desktop WSL sessions carry no pipeline protection and are not
for governed repositories, that PO and signing commands run in the integrated or an external terminal, that the Desktop surface is
unverified and names this item, and that Desktop loads no PowerShell profiles; four RED cases mutate that text and are detected. The four
live-host checks (bootstrap line, guard denial with plugin-supplied hooks, background Goldfish, statusLine identity) are skipped as
`native: pending` and need the real Desktop app. This item stays open for that host verification only.

### Blocker analysis 2026-10-22

Read-only survey of the open clauses that the delivery remeasure assigned to native-host, verify-wsl, po-decision or po-signature (evidence: `specs/sprint-alfred-epic/evidence/blocker-analysis-2026-10-22/`). Status key: LINUX-RUN and WINDOWS-INTEROP-RUN are runs an agent can do from the WSL host; HOST-SESSION-NEEDED, PO-DECISION and PO-SIGNATURE are not agent work.

- **HOST-SESSION-NEEDED** — Open the repository in the Claude Desktop app (Windows path) and record the bootstrap line, a guard denial, a background Goldfish dispatch and the statusLine identity
  Needs the Claude Desktop UI with real model turns; no UI automation exists here. The docs slice is already delivered and pinned (15 cases, 10 pass, 5 skipped as native: pending); only these four live checks remain.
