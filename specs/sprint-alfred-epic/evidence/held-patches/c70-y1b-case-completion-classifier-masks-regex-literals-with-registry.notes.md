# C70 Y1B — the case-completion vulnerable-suite classifier masks regex literals, with its pins moved to the measured classifications

Successor of the cancelled slice C70-Y1. Criterion binding: AC-264 is the closest existing accepted criterion (fresh bounded attempt under its unchanged Spec text); the PRD and the Spec are unchanged.

Order: the patch is the delta `86b0e0a98de0..HEAD` of a clone that already carries C70 waves 1 to 7 and the ADR-0056 T1 addendum (it edits the same files, and `verify-command-preflight.test.mjs` exists only after slice O). It does NOT apply to the real checkout until those are applied first; `apply --check` against the integration clone is exit 0.

## What it changes

- `harness/scripts/check-verify-case-completion.mjs`
  - `classifyVulnerableSuite` masks with `maskNonCode(source, true)`. Before, an apostrophe or quote inside a regex literal opened a string state that swallowed the code after it, so a suite with several `test(...)` calls could look like `node-test-single`.
  - `topLevelElements`, the `matchingClose` call in `closedCompletionRegistration` and `maskNonCode(body)` of the onboarding recorder block get the same flag. The first two read the registration envelope `registerTestCaseCompletion({ cases: [...], fd, maxBytes })`, and the case bodies in `cases` can hold regex literals; the third masks a real suite block, like its sibling at the direct-invocation guard that already passes the flag. Measured: a required suite whose case holds `/it's/u` was refused with `REQUIRED-PROTOCOL ... does not import and invoke registerTestCaseCompletion` (RED), and is admitted after the change. The `closedCompletionRegistration` `matchingClose` call is not on the briefed line list; it is the same failure class (same defect, same shared cause) and is named here as a deviation.
- `harness/scripts/check-verify-case-completion.test.mjs` (pins move, no existing row, assertion or digest weakened; every changed row carries a dated comment)
  - VCR02: two new assertions inside the existing case (the VCR case count stays 32): a two-`test(...)` source with an apostrophe in a regex literal in the first call classifies `null`; a `required` fixture with `/it's/u` in a case body stays admitted.
  - VCR01: `critic-packet-release-tests` enters `newlyCounted` (null -> node-test-single 31); `pin-installed-design-trailer-example-is-rejected-by-git-guard-tests` leaves it (node-test-single 60 -> null); `codex-isolated-critic-contract-tests` is re-added through `convertedSinceR8` and `convertedSinceR5` (node-test-single 92 -> null). The R8 digest (`e7fa11eb…`) and the R5 digest (`6c383169…`) stay as pinned because every leaving identity is re-added from its registry row; arithmetic: 266 + unchanged `newlyCounted` length - 4 converted = 366.
- `plugins/pipeline-core/lib/verify-command-preflight.test.mjs`: the original apostrophe is restored (`/must name the project's own test command/u`), so the real case is the regression proof.

## Measured effect (classifier before vs after, over every registry entry)

| suite | before | after |
|---|---|---|
| pin-installed-design-trailer-example-is-rejected-by-git-guard-tests | node-test-single 60 | null |
| codex-isolated-critic-contract-tests | node-test-single 92 | null |
| critic-packet-release-tests | null | node-test-single 31 |
| po-gate-authority-fixture-tests | throwing-check-wrapper 72 | throwing-check-wrapper 73 |
| post-compact-reground-tests | throwing-check-wrapper 20 | throwing-check-wrapper 25 |

Checker summary: before `393 entries, 367 conservatively classified suites`, after `393 entries, 366 conservatively classified suites` (`node scratch/agent-out/run-in.mjs scratch/agent-out/c70-y1b harness/scripts/check-verify-case-completion.mjs`, exit 0). The two throwing-check-wrapper rows are not in `newlyCounted`, so no `sites` pin moves for them.

Registry rows (`harness/config/verify-case-completion.v1.json`): unchanged on purpose. `critic-packet-release-tests` is already `required` and already uses the completion protocol; the two suites that stop classifying vulnerable keep their `legacy-process-only` rows (they have not adopted the protocol, and the checker accepts such a row for a non-vulnerable suite); registry count stays 393.

## Other `maskNonCode` callers (each flipped alone and measured over the repository registry; the checker result and all 393 classifications equal the fixed baseline in every case)

- Changed (regex literal can occur; each measured alone: no classification and no checker finding differs from the fixed baseline, so no suite beyond the five flips):
  - `topLevelElements` (line ~153): yes, registration-envelope properties hold case code; exposure shown by the second RED assertion.
  - `closedCompletionRegistration` `matchingClose` (line ~261): yes, the call runs over the case bodies; same RED assertion.
  - onboarding recorder block `maskNonCode(body)` (line ~219): yes, it masks a real suite block; measured effect none.
- Left unchanged:
  - `maskNonCode(argument)` (~228) and the recorder call `matchingClose` (~225): no, the argument must be the closed `{caseIds, fd, maxBytes}` shape; a regex literal there already fails the closed-shape check. Measured effect none.
  - key extraction in `closedCompletionRegistration` (~268): no, it reads only the property's leading identifier. Measured effect none.
  - `parseVerifyCaseCompletionPolicy` masks and its `matchingClose` (~333, ~336, ~341): no, they read the closed literal policy grammar of a verify.mjs registration element. Measured effect none.

## RED first

The first VCR02 assertion (apostrophe in a regex literal inside the first of two `test(...)` calls) was run RED before any production edit: `a regex literal with an apostrophe must not hide the second node:test call`, actual `{ classification: 'node-test-single', sites: 2 }`, expected `null`. The second VCR02 assertion (registration envelope with `/it's/u` in a case) was added after the classifier edit, once the callers were being measured, and was run RED before the `topLevelElements` and `matchingClose` edits: `REQUIRED-PROTOCOL required does not import and invoke registerTestCaseCompletion`. VCR01 was red until the pins moved. No RED evidence file was written (quoted here instead).

## Why the two suites leave the list

Both are not over-masked: `installed-design-trailer-example-is-rejected-by-git-guard.test.mjs` has 14 real `test(` call sites and `codex-isolated-critic-contract.test.mjs` has 22 (`rg -c '^\s*(test|nodeTest|it)\('`), so with regex literals masked the classifier counts two or more and returns `null` as for any multi-case node:test suite.

## Checks (in the clone, one suite at a time, run through `test-in.mjs` directly; no `capture-evidence.mjs` evidence files were written)

- `check-verify-case-completion.test.mjs`: 32 of 32 pass.
- `verify-command-preflight.test.mjs`: 15 of 15 pass.
- `check-verify-case-completion-augmentation-policy.test.mjs` (the other suite that uses the checker): 8 of 8 pass.
- This patch's `.check.test.mjs`: 2 of 2 pass (patch exists, touches only the four named files).

## Not changed / not proven

- `harness/scripts/verify.mjs` and the registry JSON are untouched; no suite is marked safe that the classifier still reports vulnerable.
- The classifier's regex-literal heuristic (a `/` after an operator, bracket, `=>`, `return`, `throw` or `case`) is unchanged; a division after one of those tokens would still be read as a regex. Template-literal `${...}` regions are still not parsed.
- The full Verify run, Critic review and PO acceptance are pending (batch gate, Coordinator).
