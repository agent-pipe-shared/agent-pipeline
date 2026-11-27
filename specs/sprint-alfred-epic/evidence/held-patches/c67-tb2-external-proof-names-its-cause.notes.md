# c67-tb2 — a CRITICAL-PROOF-EXTERNAL-PATH refusal names which of its three causes fired and the repair for that cause

Toil sweep T24b, the undelivered item (b) of the C66 TB slice (see `c66-tb-refusals-name-their-repair.notes.md`, section "Not delivered"). Criterion binding: AC-175 is the closest existing accepted criterion; the PRD and the Spec are unchanged. The patch applies to the repository HEAD (`apply --check` exit 0).

## What

- `pipeline-state-c34-4.mjs` `externalPublicJson`: the refusal result now carries a typed `cause` next to the unchanged code `CRITICAL-PROOF-EXTERNAL-PATH`: `not-absolute` (not a string or not an absolute path), `unreadable` (the path does not resolve: missing or inaccessible), `inside-repository` (it resolves into the repository). `verifyCriticalHumanProof` hands the `cause` of the first failing artifact on its failure result. The root and the proof path are both resolved with `realpathSync.native` before the (unchanged) outside-root comparison.
- `pipeline-state-c34-11.mjs` `criticalProofRefusalHint(code, renewal, mirror, cause)`: a fourth optional parameter. The existing hint text is byte-identical (moved unchanged into a private helper); for this code and a known cause one sentence is appended: `Cause: <name>. <what is wrong> Repair: <the one step that clears it>.` Without a cause (older callers, other codes) the output equals the old output.
- Call sites thread the cause as a property of the result object they already hold (no module-level slot): `pipeline-state-c34-11.mjs` (residual acceptance), `pipeline-state-c34-15.mjs` (approve-push, with the mirror), `pipeline-state-c34-12.mjs` (four `refuse` closures plus the Critic acknowledgement closure take `(code, detail, cause)`), `lib/verify-replacement.mjs` (`refuse`). The fragment `then read the next step from the same inspect readback` is untouched.

## Why

One message for three different triggers sent an agent reading plugin source. The three repairs differ: pass absolute paths, pass the external files instead of a copy in the project, or wait for / correct the file that does not exist yet.

## Tests (all in the two files the briefing named)

- `pipeline-state.test.mjs`: four cases, three through the real `approve-residual-acceptance` call site (one per cause) and one for physical comparison (a symlink outside the repository that points into it is refused as `inside-repository`; a symlink inside the repository that points to an external file passes the path check). The existing message prefix is asserted unchanged in the first case.
- Restated in place, same intent, with a written reason in the code: the end-anchored push pin (`CRITICAL-PROOF-EXTERNAL-PATH\); external proof was not consumed\. ...\.$`) now ends after the new `Cause: unreadable ...` sentence (the attempt carries no signed files yet, so the trigger is `unreadable`); the end anchor moved behind the appended sentence, nothing was loosened. `project-onboarding-v3.test.mjs` gained an assertion for `Cause: not-absolute.` (its relative proof paths). The three "The three proof paths must be absolute" pins in `pipeline-state.test.mjs` are unanchored at the end and pass unchanged; no existing case was changed, weakened, skipped or deleted otherwise.
- RED (inside the clone, original code, `scripts/pipeline-state.test.mjs` aggregate): 4 of the new cases FAILED (`The input did not match the regular expression /Cause: not-absolute\. ...`, likewise for `inside-repository`, `unreadable`, and the symlink case).
- One of my own step-1 cases was corrected after the first GREEN run, with a reason: the "inside the repository" case pointed at a file that did not exist, which is the `unreadable` trigger, so the fixture now creates the file (the existing 3779 case has the same property and still passes because it is unanchored). The symlinked-ROOT case I first wrote cannot run: the State authority refuses a symlinked repository root as a whole (`WT-PATH-TYPE`) before the proof check is reached, so the physical comparison is proven on the proof-path side.

## Checks (GREEN, clone final state, one at a time)

- `scripts/pipeline-state.test.mjs`: 1 of 1 (aggregate), exit 0; the four C67 cases print PASS.
- `lib/project-onboarding-v3.test.mjs`: 1 of 1, exit 0.
- `node --test ...c67-tb2-external-proof-names-its-cause.check.test.mjs` in the real checkout: 3 of 3.

## Not changed / not proven

- The refusal code and the set of refused inputs are unchanged; the `CRITICAL-PROOF-EXTERNAL-FILE` and scratch-mirror codes carry no cause.
- `realpathSync.native` differs from `realpathSync` only for short-form or case-folded spellings (Windows); on this Linux host both give the same answer, so the short-form behavior is NOT proven by a test. A symlinked repository root is not provable through `run` (see above).
- `externalPathIsOutsideRoot` and `localPushScratchJson` (its own `realpathSync`) are unchanged.
- No full Verify and no other suite were run. A new test file is not added except the briefed check file, which needs no Verify registration for the patch to apply.
