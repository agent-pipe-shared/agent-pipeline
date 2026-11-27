# Three signatures instead of two at the end of the happy path (input to C68)

PO observation (2026-11-27, greenfield runs on Claude, Codex and Antigravity,
signature mode, installed `0.7.0+<runner>.20261127085829.085ee31`, i.e. C67C):
the end of the happy path asks for three signatures where two (product
acceptance at the close, push) are expected. Measured read-only in the three
runners' own session transcripts with the scratch helpers
`scratch/c68/sig-kinds.mjs` and `sig-timeline.mjs`. Signature kinds per run:

| Runner | Design | Third signature | Acceptance | Push |
| --- | --- | --- | --- | --- |
| Codex (WSL) | yes | `acknowledge-caller-authored-critic` before the close | yes | yes |
| Antigravity (Windows) | yes | `acknowledge-caller-authored-critic` before the close | yes | (not reached in the read window) |
| Claude (WSL) | yes | `spec-addendum` after Critic round 1 (mid-path) | yes | yes |

The PO reaction in the Codex run, verbatim from the transcript: "das habe ich
doch jetzt schon zum 3. mal gemacht?!" and "das fühlt sich nicht sehr rund an".

## Causes

1. **Codex: the ADR-0123 fold is wired but inert.** C66 TF2 and C67 TF2W
   added `probeCriticRoute` and the optional `criticFallbackAck` key on the
   design approval binding, so that the one design signature covers the
   caller-authored Critic fallback and the close accepts it
   (`criticFallbackAckAtClose`). Production passes no receipt path, so the
   probe answers `unknown` and no binding ever carries the key (TF2W notes,
   section "Receipt path": "no real binding will carry the acknowledgement
   until a caller supplies a receipt path"). The close then stops with
   `CLOSE-CRITIC-CALLER-AUTHORED` and asks the separate acknowledgement as
   before. On WSL the Codex native Critic route failed in the earlier greenfield
   run too (child stdio error, C66 TF2 notes), and the Advisor route already
   types WSL as unavailable before launch; whether the Critic route may be
   typed the same way without the receipt is to be checked in the slice.
2. **Antigravity: a mistyped return id downgrades the Critic.** Round 3
   passed with no findings, but the Critic subagent typed a wrong parent
   conversation id in its return; the finalizer recorded the verdict as
   `caller-authored-fallback`, and the close stopped with
   `CLOSE-CRITIC-CALLER-AUTHORED`. The agent's own reading in the transcript:
   a typo in the child identifier made the finalizer log a fallback marker
   instead of the real conversation id. The independence of a real Critic
   child should come from the host-observed child conversation, not from an
   id the child types; a mismatch should be a typed repair (re-bind with the
   host-observed id), never a silent downgrade that costs a signature.
3. **Claude: a content-driven Spec addendum.** Critic round 1 found two
   errors in the Spec itself; the correction went through a Spec addendum,
   which needs one PO approval (ADR-0095). That signature is a real decision
   (it changes what the correction implements) and not a happy-path defect;
   it only adds to the count when the Critic finds a Spec error.

## Proposed for C68

- Codex: present-plan decides the fallback for the Codex runner on WSL
  without a receipt (the route is typed unavailable there), so the design
  binding carries `criticFallbackAck` and the close reads it; the signing
  description already names it (TF2W). Test: a present-plan on a Codex/WSL
  environment produces the key, the close admits the fallback without a
  separate acknowledgement, and a route that differs at Critic time still
  asks the separate one (ADR-0123 unchanged).
- Antigravity: the Critic finalizer binds the child by the host-observed
  conversation id; a typed id that differs is refused with a repair that
  names the observed id, instead of being recorded as caller-authored.
  Test: a mistyped id never yields `caller-authored-fallback` for a real
  child.
- Claude: no change; the close message may say why a Spec addendum signature
  was needed.

Not proven here: the end-to-end runs on the three runners; that needs the
PO's next greenfield round.

## PO decision (tile, 2026-11-27, after the Antigravity and Codex reports)

Two signatures at the end: product acceptance and push. The PO's words:
"wir machen eins aber ich will auch die root cause ontop fixen also warum
sind die nicht isoliert machbar!?"

1. **No separate Critic acknowledgement signature.** Until the close, a
   reduced-assurance or caller-authored Critic disposition is agent and
   runner business. The acceptance signing request names it explicitly in
   its purpose text and in its binding: which round, which route, why
   reduced, which findings are open. Signing the acceptance accepts it
   consciously. ADR-0123's fold of the acknowledgement into the design
   signature is superseded; its early route probe stays as a status
   warning, with no signature. A new ADR and register entry are needed
   (EL-04).
2. **Fix the root cause on top: the Critic must run isolated, so that the
   fallback stays the exception.**
   - **Antigravity.** Rounds 1 and 2 ran isolated
     (`source-issued-origin`). Round 3 was isolated in fact and was
     downgraded only by the mistyped return id. Fix: bind the child by the
     host-observed conversation id; a typed id that differs is refused
     with a repair naming the observed id.
   - **Codex on WSL.** The native isolated Critic route itself fails. In
     C66 it showed a child stdio error. Today's run reports "functionally
     read-only, model identity unknown, OS isolation not attested" (X1).
     The cause is not traced yet. The C68 slice first reproduces the
     native route on WSL, then fixes it, so that a Codex Critic is attested
     read-only with a known model.
   - **Start check.** The route is tried once at the start (X4). A failure
     shows before implementation, not at the close.
3. Unchanged: a Spec addendum and a guard override stay their own PO
   approvals, because they are real content decisions.
