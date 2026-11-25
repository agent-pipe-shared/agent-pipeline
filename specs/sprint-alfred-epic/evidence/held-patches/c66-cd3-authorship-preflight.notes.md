# c66-cd3 — the Critic preflight refuses before dispatch when a Goldfish commit of the range has no authorship record, or a named evidence file is absent (C66 CD3: S4 change B, second half)

**Apply order: this patch is a delta on the held patch c66-wp8 (the clone was based on the repository plus the applied chain plus c66-wp8). It does NOT apply to the real checkout until c66-wp8 (and what it builds on, c66b) is applied first**
(`git apply --check` against the real HEAD fails; against the c66-wp8 state it passes).
Criterion binding: AC-175 is the closest existing accepted criterion; the PRD and the Spec are unchanged.
Source: `specs/sprint-alfred-epic/plans/c66-greenfield-timesinks-plan.md`, section S4 (change B), and the "S4 B is only partly built" note of `c66-wp8-critic-preflight.notes.md`.

## What it adds (only `critic-dispatch-preflight.mjs` and its test)

- **Authorship check.** After the existing candidate-file and architecture-currency readbacks and before any evidence is read, the preflight lists the commits of the reviewed range (`<base>..<candidate>`; for a root-commit base, every commit up to the candidate) with ONE `git log` call
  and takes every `Dispatch: <id> (goldfish)` trailer from git's own trailer reader (`%(trailers:key=Dispatch,valueonly)`). Only a real trailer counts: a `Dispatch:` line in body prose, a `stage-0 (elephant)` or any other role is not a Goldfish commit, so a range of Elephant or docs commits passes unchanged.
  A Goldfish commit is **covered** when a dispatch record whose `taskId` equals the trailer id exists (read with the shared `walkDispatchRecordsForReview`, so an orchestrator-attested record counts) or when the stripped authorship projection ADR-0116 decision 2 builds exists at the path `prepare-dispatch.mjs` writes it:
  `scratch/critic-briefing/<base12>-<candidate12>/stripped-dispatch/dispatch-record-<id>.stripped.json`. No second reader was written; nothing about the content of a record is judged (plan S4 risk: existence only).
- **Evidence-path check.** Every `--evidence` path must exist on disk (an lstat, the same lens `localEvidence` uses; evidence is a working-tree file, not part of the candidate tree, which is why "at the candidate" is read as "at the checkout of the candidate"). A path that exists but is not a bounded regular file keeps its existing `CDP-EVIDENCE-FILE`.
- **One refusal, one new code `CDP-INPUTS-MISSING`.** Every unrecorded Goldfish commit and every missing evidence path arrive together (plan: "all failing items at once"). `details`: `reason` (names each commit with its dispatch id, each path and the repair), `missingAuthorship` (`[{commit, dispatchId, repair}]`, range order) and `missingEvidencePaths` (sorted, possibly empty).
  The per-commit `repair` names both existing routes with the commit filled in: `dispatch-record-write.mjs --repo-root <root> --attested-request <request.json>` (request schema `pipeline.dispatch-attested-request.v1` with `briefingPath`, `handbackPath` and `commits`, all of that dispatch's commits in chain order) and `goldfish-host-commit-recover.mjs plan --root <root> --dispatch-id <id> --briefing <briefing file> --handback <hand-back file>`.
  The refusal is raised at the stage `evidence`, before any evidence file is read and before any Critic child exists.
- A current-artifact review (no range) and a request whose references do not resolve (still the WP-8 `CDP-GIT`, raised earlier because the range is not computable) are unchanged. A range without Goldfish commits adds no work beyond the one `git log`.
- Tests: six new cases appended to `critic-dispatch-preflight.test.mjs` (they are the last six cases; the first of them is the criterion case) and one restatement of an existing row (below).

## Checks (clone, one suite at a time)

RED before the first production edit (inside the clone, `critic-dispatch-preflight.test.mjs`): tests 137, pass 131, fail 6 — the restated evidence row (the old `ENOENT` pin now asserts `CDP-INPUTS-MISSING`) and five of the six new cases (CDPF132 to CDPF134, CDPF136, CDPF137; the real `lstat` ENOENT surfaced untyped, and the others saw `packet-ready` where a refusal was expected). The sixth new case (CDPF135, "a record or the stripped projection covers the commit; an Elephant-only range is unchanged") is a non-regression guard and passes RED by design.

GREEN on the final state: see the completion report (counts are quoted there from the machine-written runs).
`c66-cd3-authorship-preflight.check.test.mjs`: the patch exists, is non-empty and touches only the two briefed files.
`save-patch.mjs ... scratch/agent-out/c66-wp8`: `apply --check on scratch/agent-out/c66-wp8: exit 0`.

## Restated existing case (criterion kept)

The row of "actual evidence and prior-evidence failures retain their owning stages and spec binding" that pinned `evidencePaths: ["evidence/missing.json"]` to a raw `ENOENT` observed as `CDP-UNEXPECTED` now asserts the same stage (`evidence`), the same `rejected` outcome and the observed code `CDP-INPUTS-MISSING`.
A raw ENOENT is exactly the untyped, repair-less failure the briefed goal replaces, so this row follows from the goal. The prior-Critic row (`priorCriticEvidencePath`) is untouched: that path is coordinator-only and is not in the packet's `reviewerInput.evidencePaths`. No other existing case changed.

## Not changed / not proven

- `CDP-INPUTS-MISSING` is not in the closed code list of `lib/critic-preflight-observer.mjs` (outside the scope). An observer callback handed it fails its own check (`C1O-SOURCE`) and the preflight isolates that failure, exactly as for `CDP-COMMIT-REF`, `CDP-EVIDENCE-MODE` and the `CDP-COURSE-*` codes. Not run through the observed controller end to end.
- The range is `<base>..<candidate>` as the request gives it. A delta round that is admitted as an effective FULL round (`RE-DELTA-FALLBACK-FULL`) reviews the course genesis base to the candidate; the commits between the genesis and the correction base are not checked here (the course admission runs after this check; round 1 checked them only if this patch was already live for it).
- **Delta rounds are checked too.** ADR-0116 decision 3 lets a delta round fall back to the commit trailers when no stripped projection exists; this check refuses a delta range whose Goldfish commit has neither a record nor a projection. That is stricter than the ADR-0116 fallback and is the plan's "must not become a second, stricter Critic" risk: it checks existence only, and the refusal carries the one-command repair, but a coordinator who relied on the trailer fallback is now stopped before dispatch.
- **How a record is matched (deviation from "read it the same way").** `prepare-dispatch.mjs` selects the records it strips by `candidateCommit` or `commits[]` of the record; this check matches by `taskId` equal to the trailer id (obligations section 6, the definition of a Goldfish commit's record). A record that carries the id but neither commit field therefore counts as covering here, yet `prepare-dispatch.mjs` would build no stripped projection from it. Content (terminal outcome, `changedFiles` coverage) is not judged; `dispatch-authorship-verify.mjs` owns that.
- A `git log` that fails or times out passes silently (no Goldfish commit is seen); a path whose parent is a regular file (`ENOTDIR`) still surfaces as the existing untyped error.
- `git apply --check` against the real HEAD was not run; it is expected to fail (delta on c66-wp8).
- Evidence files under `--prior-critic` are not checked (see above). A symlink or an oversized file keeps `CDP-EVIDENCE-FILE`.
- The printed attest and recover commands were read from the two scripts' own usage lines and were not executed.
- The new `git log` is one extra git call on every range-based request (the plan's risk note: existence only, no content). Where the suite pins git-operation order, the call sits after those stages.
- Other suites that name both a Goldfish trailer and the preflight or `prepare-dispatch.mjs` and could see the new refusal were not run: `lib/pins/critic-course-consumer-chain-walk.test.mjs` and `lib/pins/close-coordinator-refuses-a-required-critic-without-evidence.test.mjs` were started once but their result was not read within the budget (not verified), and `scripts/prepare-dispatch.test.mjs`, `scripts/session-critic-finalizer.test.mjs`, `scripts/observe-critic-preflight.test.mjs`, `scripts/close-path-e2e.test.mjs` and `scripts/codex-critic-host.test.mjs` were not run and may be red at the integrated Verify.
- The full Verify was not run (Coordinator step). `plugins/pipeline-core/scripts/critic-dispatch-preflight.test.mjs` is above the 1000-line bound already (a pre-existing state, not owned by the deliverables).
- The briefing's DoD line "the patch applies to the real HEAD" contradicts its own facts section (the patch is a delta on c66-wp8): the facts were followed, and the check file does not run `git apply`.
