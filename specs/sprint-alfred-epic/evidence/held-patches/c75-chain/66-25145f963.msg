feat(host-commit): C75 AM a host commit that does not land names its cause and retries a locked index once

PO tile 2026-12-03 (Claude Windows greenfield 070_15: host-commit drift).
A DRIFT result of the shared admission carries a closed drift record:
cause class (index-locked, index-staged-foreign, head-moved-overlapping,
head-moved-disjoint-but-refused, worktree-foreign-change, unknown), at
most 20 paths, the sibling dispatch id, HEAD expected/observed and the
attempt count. The finalizer retries only a transient cause (a locked
index, or staged paths owned entirely by a running sibling): at most 3
attempts, jittered backoff, at most 5 s and inside the stop's remaining
time, re-admitting each time; a lock is never removed. The stop-failure
record carries the drift; the recover plan prints the cause first and no
longer advises unstaging a sibling's paths. The next Windows greenfield
is the proof.

agy-final-return AFR18 restated (QG-04): the top-level DRIFT refusal keeps
its exact detail and additionally carries drift cause unknown.

Cases AHC38-AHC45, NGHF82, NGHF83, two recover cases.

AI-Assisted: true
Dispatch: stage-0 (elephant)
