# Two signatures at the end: the acceptance signature carries the Critic disposition

> Agent-Pipeline · Sprint Alfred · as of 2026-11-27

**Status:** draft (PO decision in a tile on 2026-11-27; numbered at acceptance per ADR-0069 D2)

**Supersedes:** [ADR-0123](0123-the-critic-fallback-acknowledgement-rides-on-the-design-signature.md)
Decision 2 (the acknowledgement folded into the design signature) and the separate caller-authored
Critic acknowledgement that [ADR-0110](0110-a-critic-round-or-split-entry-may-be-skipped-by-a-po-exception.md)
relies on. ADR-0123 Decision 1 (the early route probe) stays, as a status warning only.

## Context

The greenfield runs of 2026-11-27 on Codex and Antigravity asked the PO for three signatures at the
end of the happy path instead of two (`specs/sprint-alfred-epic/plans/c68/third-signature-at-close-2026-11-27.md`).
- On Codex the native Critic route was unavailable on WSL, and the fold of ADR-0123 was inert,
  because production passes no receipt path.
- On Antigravity a mistyped return id downgraded an isolated Critic to `caller-authored-fallback`.
  Its one-hour proof window then expired, and the PO signed twice.

The PO's reaction: "das habe ich doch jetzt schon zum 3. mal gemacht?!".

## Decision

1. **At most two signatures close a feature: product acceptance and push.** No separate signature
   acknowledges a reduced-assurance or caller-authored Critic disposition.
2. **Until the close, the Critic disposition is agent and runner business.** The run records it
   with its cause, and it never stops for a PO act.
3. **The acceptance signing request names the disposition explicitly.** Its purpose text and its
   binding carry the Critic round, the route (native isolated, instruction-bound fallback,
   caller-authored), the reason the assurance is reduced, and the open findings. Signing the
   acceptance accepts that disposition consciously; the audit bundle shows it next to the
   acceptance.
4. **An acceptance signature over an unnamed disposition does not count.** A reduced-assurance
   disposition that the signed binding does not name leaves the close refused. The PO never
   accepts a disposition the request did not show.
5. **The root cause is fixed as well, so the fallback stays an exception:**
   - The Antigravity Critic child is bound by its host-observed conversation id. A typed id that
     differs is refused with a repair naming the observed id, and never recorded as caller-authored.
   - The Codex native isolated Critic route works on WSL.
   - The route is tried once at the start of a run, so a failure shows before implementation.
6. **Unchanged:** a Spec addendum ([ADR-0095](0095-a-spec-correction-during-implementation-is-a-signed-addendum.md)) and a human guard override
   stay their own PO approvals, because each one is a content decision.

## Consequences

- A run with a fallback Critic asks the PO twice at the end, not three times.
- The acceptance request becomes longer. It must stay readable as one statement.
- Stated cost: the independent four-eyes record of the review quality is no longer a separate act.
  It is part of the acceptance statement.
- A later per-stakes rule may bring the separate act back for `stakes: critical`. That would need
  its own ADR.
