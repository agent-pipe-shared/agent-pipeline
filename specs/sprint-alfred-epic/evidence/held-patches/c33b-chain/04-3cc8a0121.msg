fix(close): the residual acceptance pre-check reads the private approval store through the verified reader (C34-G1)

approve-residual-acceptance records the PO's acceptance in the private
approval store and leaves the project State alone, but the one-shot close
read only state.residualAcceptance.lastAccepted and stopped with
ONESHOT-CRITIC-NOT-PASSED right after a verified, signed acceptance (Codex
greenfield). residualAcceptanceVerifiedForPacket (lib/critic-verify-
readiness.mjs) loads the private record for the packet and admits it only
through readBoundConsumedCriticReceipt, the reader Verify and the close
admission use: packet, receipt digest, reviewed candidate and the exact
open findings must match and the record must verify in the approval mode.

AI-Assisted: true
Dispatch: stage-0 (elephant)
