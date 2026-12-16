---
schema: pipeline.backlog-item.v1
id: pipeline.os-container-isolation-and-uniform-read-scope-enforcement
type: security-hardening
owner: pipeline
status: open
created: 2026-12-16
source: "Candidate 112/113 Claude WSL and Antigravity Windows greenfield analyses (Block B deferred post-0.7 backlog, PO decision 2026-12-16)"
sprint: none
done_when: manual
---

# OS/container isolation for Critic/Goldfish and uniform read-scope enforcement across native read tools

## Description

Today, Critic read-only assurance (`functional-equivalent-read-only; OS isolation not asserted`) relies on runner hooks rather than OS/container boundaries, and read-scope/excluded-path checks behave differently across native `Read`, `Grep`/`Glob`, `rg`, `ls`, and runner-specific host injections (such as Claude Code 2.1.348 auto-forwarding parent user messages via `forwardedIntent`).

## Triggering situation

Observed in `Rune_claude_070_112` (where Claude Code 2.1.348 injected `forwardedIntent` into Critic subagent transcripts and excluded-path reads differed between shell and native tools) and in `Rune_agy_070_112` (where Antigravity native subagents lack OS-enforced read-only filesystem mounts).

## Affected artifact

- `plugins/pipeline-core/lib/passive-read-policy.mjs`
- `plugins/pipeline-core/lib/guard/read-scope.mjs`
- `plugins/pipeline-core/scripts/critic-dispatch-preflight.mjs`
- `docs/runtime-boundary.md`

## Proposal

1. Unify excluded-path and secret-root read enforcement across native `Read`/`Grep`/`Glob` and shell read lanes (`ls`, `rg`, `cat`, `git show`) through one canonical policy evaluator.
2. Provide an optional container / OS-sandboxed read-only Critic runner adapter (detached read-only worktree mount, clean environment, zero parent-session attachment forwarding) for high-assurance / regulated deployments.

## Triage

- **Decision:** deferred — post-0.7.0 (PO decision, 2026-12-16).
- **Rationale:** Requires host/container runtime infrastructure beyond 0.7.0 hook-level governance; 0.7.0 discloses host caveats transparently instead.
- **Date:** 2026-12-16
