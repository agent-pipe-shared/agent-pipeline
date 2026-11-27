# The Pipeline hardens the private folder of a Goldfish worktree it registered

> Agent-Pipeline · Sprint Alfred · as of 2026-11-27

**Status:** draft (PO decisions in two tiles on 2026-11-27; numbered at acceptance per ADR-0069 D2)

**Amends:** the rule that the Pipeline never repairs an ACL (`windows-authority-unavailable` is
reported, never repaired), for one class of folder only.

## Context

On Windows every new worktree inherits its parent's ACLs. Antigravity creates a
`Workspace: "branch"` worktree for each deep Goldfish run, so each run stopped on
`WIN-AUTH-PRIVATE-ROOT` and needed a manual `icacls` from the PO
(`specs/sprint-alfred-epic/plans/c68/agy-windows-consumer-findings-2026-11-27.md`, finding 2).

## Decision

1. **The one class of folder the Pipeline may harden** is the `project` folder of a worktree that
   meets every condition below:
   - it belongs to a Goldfish dispatch this repository registered;
   - it is listed in this repository's `git worktree list`;
   - it is a physical directory with no reparse point;
   - its dispatch record is present.
2. **What the hardening does:** it removes the inheritance, grants full control to the current
   user only, and reads the ACL back. The read-back result is recorded in the dispatch evidence.
   A failed read-back stays `windows-authority-unavailable`.
3. **Any folder outside that class is never touched.** The primary checkout, a user-made
   worktree and a linked folder all keep today's rule: the Pipeline reports the cause and names
   the command, and never repairs.

## Consequences

- A deep Goldfish on Antigravity and Windows starts without a manual `icacls`.
- The ACL repair code is limited to a test-pinned class predicate. A change to that predicate is a
  guarded change.
