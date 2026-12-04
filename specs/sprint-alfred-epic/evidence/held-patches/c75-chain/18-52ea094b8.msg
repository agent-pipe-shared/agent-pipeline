fix: C75 B a Critic shard retry declares its attempt and replaces the earlier one, every repair names a route of the running runner, and an aborted round releases with its outputs kept

R-1 (PO tile 2026-12-02). Held patch c75-b by Goldfish
C75-B-CRITIC-SHARD-RETRY-REPLACES-ITS-FIRST-ATTEMPT: a return marked
scope:<entryId> attempt:N replaces the earlier returns of its entry in the merge
and in the finalizer gate (the superseded attempt stays named in the evidence);
critic-round close --release keeps outputs as evidence; a plain critic-round
prepare takes --confirm-full-round.

AI-Assisted: true
Dispatch: stage-0 (elephant)
