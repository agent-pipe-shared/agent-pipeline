# A write-free browser-verifier role checks the built product in Verify

> Agent-Pipeline · Sprint Alfred · as of 2026-11-27

**Status:** draft (PO decision in a tile on 2026-11-27; numbered at acceptance per ADR-0069 D2)

## Context

Spec and `happy-path.md` ask the agent to open the finished product and look at it before the
hand-over. In the Antigravity greenfield run of 2026-11-27 the runner's own `browser` subagent was
refused by the dispatch guard (`DISPATCH-WRITE-CARRIER-REQUIRED`), because `browser` is no
Pipeline role. The browser check stayed an open manual item. The native run of the same course ran
a headless Chromium end-to-end test (`specs/sprint-alfred-epic/plans/c68/agy-greenfield-report-2026-11-27.md`,
row A5).

## Decision

1. A new role, `browser-verifier`, joins Goldfish, Critic, plan-verifier and readiness-reviewer
   for all three runners (Claude Code, Codex, Antigravity).
2. **What it does:** in the Verify phase it opens the built product headless or over `file://`.
   It checks the console for errors, the declared viewports and the core user paths of the
   acceptance criteria, and writes one report as evidence.
3. **Write-free:** the role writes no product, test, state or plan file. Its only output is its
   report, under the evidence path its briefing names. The dispatch guard admits it as a read-only
   carrier, like the readiness reviewer.
4. **Not a gate, not a replacement:** it adds no new PO gate and does not replace the Critic. A red
   report is a Verify finding the Elephant routes like any other, and the PO's own look at the
   product stays an acceptance item where the Spec names one.
5. **Briefed like every role:** the dispatch is built from a template with paths only (no
   claims-to-verify list), and the model is named in the dispatch metadata.

## Consequences

- The happy path can meet its own "look at the product" step without a manual hand-over.
- Another role to keep runner-neutral: a runner without a headless browser reports the check as
  typed unavailable, never as passed.
- Browser tooling becomes an optional, detected project tool, not a Pipeline dependency.
