# C66 G1B2: restate the GG-11 pin for GG-23

Apply order: after `c66-g1b-git-add-guard.patch` (it is the delta d389e214b..ca524315f in the G1B clone).

What: `plugins/pipeline-core/lib/pins/gg11-admits-env-templates-and-test-fixtures.test.mjs` pinned that `git add .`
and `git add -A` pass the guard. GG-23 (PO decision 2026-11-25, F24) now refuses both. The case is restated in
place under QG-04 (same subject, same strength): both forms exit 2, neither refusal names GG-11, and
`git add -- src/a.mjs` still passes.

Evidence: the pins file ran 53/53 in the G1B clone with `scratch/agent-out/test-in.mjs`. `apply --check` on the
repository: exit 0.

Not proven: Full Verify and Critic are pending, like the rest of the candidate.
