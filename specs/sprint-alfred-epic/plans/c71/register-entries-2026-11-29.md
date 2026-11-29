# Candidate 71: register entries (PO tiles, 2026-11-29)

> Agent-Pipeline · Sprint Alfred · C71 · as of 2026-11-29
> `docs/state.md` points here because the handover file is at its size cap. Each entry is an
> EL-04 register entry; the ADR named in it is the formal record.

1. **Claude Windows greenfield report (TabletApp 070-12), triage tiles.**
   - W1: the guard admits `node scratch/<name>.mjs` reads and refuses a write API or a path outside `scratch/` (narrows AC-207).
   - W3/W4: every finding of medium or higher needs a triage receipt before the acceptance freeze. The verdict names the open count, and the receipts are shown in the signature.
   - W9: a vertical-slice gate for feature and epic. The start screen, one module and a browser check come before the breadth wave; mini is exempt. This supersedes the warning-only rule of 2026-11-10.
   - W10: the Stop hook is unchanged.
   - Everything else in the triage is built in C71 without a further question. Source: `specs/sprint-alfred-epic/plans/c71/claude-windows-greenfield-070-12-triage-2026-11-29.md`.
2. **Critic routing on Claude.** The normal Critic runs on Sonnet at effort high. A separate role, `critic-high-risk`, runs on Opus at effort max, and only when the PO-signed Spec declares a critical zone that the reviewed range touches. Source: `specs/sprint-alfred-epic/plans/c71/claude-windows-time-measurement-2026-11-29.md`.
3. **Windows hook cost: ADR-0127.** Decided "all three, phases first":
   - Decision 1: the heavy phases are cut.
   - Decision 2: one hook process per tool call.
   - Decision 3: a verdict receipt of at most 4 hours, bound to path, file id and ctime.
4. **ADR-0127 build design: the addendum of 2026-11-29.**
   - Decision 2 covers Claude, Codex and Antigravity alike.
   - The Claude dispatcher stops at the first refusal. The budget and worktree observers always run.
   - The receipt is plain JSON in the private tree. It is protected by the guards against the agent, not against the human, and there is no MAC.
   - On a refusal, the agent sees only the refusing guard's text.
   - The DACL receipt stays off until the Windows ctime bench (`scripts/receipt-ctime-bench.mjs`) shows every row MOVED.
   - Design: `specs/sprint-alfred-epic/plans/c71/designs/design-adr-0127-d2-d3-dispatcher-and-verdict-receipt.md`.
5. **Landing toil (PO, 2026-11-29: "for 20 candidates the dispatches have not landed their commit").** A delivered task that has a red-at-base check, or an out-of-scope pin, hands back `succeeded` with `followUps` and never `checkpoint`. The generated return contract and the host-side validator carry this rule (C71-O, C71-O2).
6. **User guide for a non-technical audience: ADR-0105 addendum, W-U4.** A PRD that declares `Audience: non-technical (<language>)` leads to a `[user-guide: <language>]` criterion in the Spec. The readiness review names a missing criterion as an advisory and never blocks. The close readback lists it as open.
