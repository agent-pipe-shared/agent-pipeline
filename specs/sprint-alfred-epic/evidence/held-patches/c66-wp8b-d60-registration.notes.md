# C66 WP8B: the D60 c8 pin names its own registration commit

Apply order: after `c66-wp8-critic-preflight.patch` (found in the integrated chain, step after `c66-cd1-partial-round-lineage`).

What: WP-8 added a commit-reference check to `scripts/critic-dispatch-preflight.mjs`: the registration commit must be the
candidate or a commit after it. Case `D60 c8` in `scripts/session-critic-finalizer.test.mjs` reused the first request's
registration commit for a second, later candidate, so the new check refused it first (CDP-COMMIT-REF) instead of the
exact-candidate evidence binding the pin is about (CDP-EVIDENCE-BINDING). The WP-8 slice did not run this suite.

Restated in place under QG-04 (same subject, same strength): the second request names its own registration commit, so the
evidence binding is again what refuses it; the held packet stays untouched and the original request still completes.
Production code is unchanged.

Evidence: in the integrated clone (c66b plus every C66 held patch up to CD1), `session-critic-finalizer.test.mjs` was 140/141
before and 141/141 after; the same single failure reproduced on the WP-8 clone alone. Integrated clone also green:
finish-feature 145/145, critic-course-admission 110/110, critic-dispatch-preflight 137/137, prepare-dispatch 50/50, pins
critic-round-cap-and-delta-scope 12/12 and close-coordinator-refuses-a-required-critic-without-evidence 40/40.

Not proven: Full Verify and Critic are pending, like the rest of the candidate.
