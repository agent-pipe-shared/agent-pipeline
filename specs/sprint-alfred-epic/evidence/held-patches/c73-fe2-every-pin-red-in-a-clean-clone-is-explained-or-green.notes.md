# c73-fe2 — every pin that was red in a clean source clone is explained or green (C73 FE2)

Applies AFTER the integration state c73-int2 head `ca5f0e3e5` (the patch is the delta `ca5f0e3e5..HEAD` of the slice clone and does not apply to the repository root before that). AC-264 is the closest existing accepted
criterion; the PRD and the Spec are unchanged. Only pin test files change; no product code, no `source-checkout-gate.mjs`, no case title (so no case-id change and no edit of the case-completion augmentations).

## What

The full glob `plugins/pipeline-core/lib/pins/*.test.mjs` run through `test-in.mjs` in the clean clone (private per-run TMPDIR under the world-writable `/tmp`) gave 4053 tests, 3951 pass, **20 fail**, 82 skipped. The failures fall in two causes, both host state the pin should not read:

| Cause | Pins (case count) | Why red in a clean clone | Change |
|---|---|---|---|
| Ambient temp parent has a group/other-writable ancestor (a 1777 `/tmp`): the session authority refuses it with `SDC-AUTHORITY-UNAVAILABLE` / `domain-ancestor-unsafe` | 18 cases in seven pins: `codex-readiness-process-root-registration`, `codex-readiness-private-receipt-omits-output-custody`, `readiness-input-omits-current-advisor-observation`, `revised-native-design-cannot-reach-a-new-advisor-course`, `advisor-question-contract-and-final-source-binding-conflict`, `codex-advisor-evidence-fails-after-host-update`, `advisor-demand-reuse-has-no-design-course-bound` (the A4/A7 pair) | Same code is green under the private TMPDIR Verify gives every suite (D73, `lib/verify-suite-private-tmpdir.mjs`) | Each of the seven pins now uses the ambient temp dir when `assertSafeAncestorChain` accepts its whole chain, else an owner-only `~/.pv` (the same fallback `human-guard-override.test.mjs` already uses); same assertions, same titles |
| A machine-stored operator label changes the recovery action | `lifecycle-inspect-omits-current-plan-spec-digests` (2: A3 unreadable planFile / specFile) | `buildInspectNextAction` answers `collect-input` only while no actor is recorded; with an operator label stored on the host (`readMachineOperatorLabel`) it returns the ready `command` | The pin calls the existing `isolateFromStoredOperatorLabel()` (lib/test-tmpdir.mjs) at load, as that helper documents for suites asserting the Git-derived actor |

No case was gated: `sourceCheckoutGate` only skips when a repository-root file is missing, which is never the cause in a clone, so a gate would have been dishonest. No red was caused by a C73 behaviour change.

## Evidence

- Before: full glob 4053 / 3951 pass / 20 fail (list above). Targeted rerun of the seven pins with `--private-tmp`: only the two lifecycle A3 cases still red, proving the first cause.
- After: the same glob in the patched clone, 4060 tests, 3978 pass, 0 fail, 82 skipped; `capability-inventory-checker-is-red-at-head.test.mjs` 17 of 17 pass.
- `check.test.mjs` asserts the patch exists, is non-empty and touches only pin test files (and, only if a case id changed, the augmentations file). It runs no `git apply`: the patch needs c73-int2 head `ca5f0e3e5` first. `save-patch.mjs ... scratch/agent-out/c73-int2` printed `apply --check on scratch/agent-out/c73-int2: exit 0`.

## Not changed / not proven

- Product code: the authority's ancestor walk (`session-authority-domain-owner.mjs`) has no boundary seam and stays strict; the pins adapt their fixtures, not the check.
- `~/.pv` is created with mode 0700 only when the ambient temp chain is unsafe; a host whose home directory is not writable would still fail those pins (it fails the same way under Verify, which uses the same location).
- The installed-copy run was not repeated here; the families are the same in the installed copy because the cause is the temp parent, which the pins now choose themselves.
- The full Verify run was not made.
