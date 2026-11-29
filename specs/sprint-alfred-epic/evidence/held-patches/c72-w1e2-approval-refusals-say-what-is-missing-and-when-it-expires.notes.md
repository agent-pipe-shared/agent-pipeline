# c72 W1-E2 — approval refusals say what is missing and when it expires (candidate 72)

Intake rows C18, B8 (message part only) and B7 (message part only) of `specs/sprint-alfred-epic/plans/c72/intake-findings.md`. The criterion binding is AC-264, the closest existing accepted criterion; the PRD and the Spec are unchanged.
Applies on the applied chain at `76c3679a0` (it is a delta of one commit; `git apply --check` against the repository passes).

## What it adds

- C18 — `approve-spec-addendum` (`pipeline-state-c34-12.mjs`, hints in `pipeline-state-c34-11.mjs`):
  - proof files named by the mirror flags that are not on disk yet (`CRITICAL-PROOF-SCRATCH-FILE`) now refuse with `SPEC-ADDENDUM-PROOF-MISSING` and its repair (wait for the signing step, then run the same command again unchanged; nothing was recorded);
  - only some of `--proof-request/--proof-authority/--proof` now refuse with `SPEC-ADDENDUM-PROOF-INCOMPLETE`, naming the flags given and the flags still missing and the repair (all three together, or none for a fresh signing request). They used to fall into the generic usage line;
  - the "PO APPROVAL OF A SPEC ADDENDUM" summary prints once per call, after the checks: with the signing request (no proof flags at all) and after a verified proof, never as the opening of a refusal that is only about the proof.
- B8 — human guard override messages (`human-guard-override-c34-6-core.mjs`, `human-guard-override-c34-3-core.mjs`):
  - the `prepare-for-signature` result carries `windowNotice`, one plain line placed before `signIntentCommand`: the window is N minutes from now (30 for a fresh plan), the absolute end, and the refreeze route if it runs out, with a fresh signature still required;
  - `HGO-EXPIRED` for an expired request (first plan and the disclosure step of `prepare-for-signature`), and for an expired plan window at that same step, now prints the exact `refreeze-plan --repo <root> --request-sha256 <sha>` command (the existing route, `refreezeHumanGuardOverridePlan`).
  - No TTL change; no signed byte, digest or index key changes. The signed disclosure is still the same four lines.
- B7 — `GUARD-GATE-STRENGTH-SHELL` (`lib/guard/gate-strength-lane.mjs`): for `architecture/boundary-policy.json` the refusal names the sanctioned route (the Edit/Write attempt that records the request, then `guard-human-override.mjs plan`) next to the Edit/Write hint. Other files keep their text; the refusal still says the shell lane itself has no override.

## Checks (in the slice clone, private TMPDIR, one suite at a time)

- `critical-action-signature-round-trip.test.mjs`: 50 of 50 pass (two new cases: missing proof, incomplete proof set; the missing-proof case also proves the summary prints once and the identical command then passes).
- `guard-gate-strength.test.mjs`: 1 file test, pass (new check GST15b inside it; the file failed on the same run before the production edit).
- `human-guard-override.test.mjs`: 200 tests, 198 pass, 1 skipped, 1 fail: `Q9 (D55)` fails with `SDC-AUTHORITY-UNAVAILABLE: domain-ancestor-unsafe` (an environment ancestry check of the private TMPDIR, outside every file of this patch). It is red at the base too: the same case, run alone against the unpatched repository checkout, fails with the identical assertion.
  The two new cases (`C72-W1E2 B8 ...`) pass.
- Held-patch check `...check.test.mjs`: 3 of 3 pass (exists, `git apply --check` on the repository, only the briefed files).

## Not changed / not proven

- The RED run before the production edit was recorded only for the gate-strength file (the file failed before the edit; the failing case was not isolated in the printed summary). The addendum and override cases were written first, but their RED run was not captured separately; the green run is the evidence.
- The `sign-intent` terminal text (`po-human-approval*`) and the stderr block of `guard-human-override.mjs prepare-for-signature` were not touched (outside the write scope): the new line is in the JSON result the agent relays, not in that stderr block. A follow-up can print it there too.
- `assertPlanNotExpired` (`human-guard-override-c34-4-core.mjs`, used by `authorize-by-signature`, `c34-7-core.mjs` lines 101 and 304) still says "refreeze the plan" without the command: outside the write scope.
- The suites gain cases (`guard-gate-strength` GST15b, two cases in each of the other two): the case-completion rows are a follow-up.
- No full Verify run.
