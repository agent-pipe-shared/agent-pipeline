# w373 - the close and Verify refusals name their runnable repair (candidate 33, slice C33-GFS3, greenfield blocker rows S3 and S4)

Criterion binding: AC-108 is the closest existing accepted criterion; the PRD and the Spec are unchanged. Slice source:
`specs/sprint-alfred-epic/plans/c33/greenfield-blockers-analysis-2026-11-20.md` section D, rows S3 and S4 (text only).

## What

Three refusal texts. The only non-literal additions are a text-selecting condition in `featurePackageDigestRoute` (which paragraph
is built) and one local `offending` array in `inspectConsumedCriticEvidenceCarryForward`; neither changes a decision, an error code, a
status, a writer, a schema, a refusal or a compared string:

1. `plugins/pipeline-core/lib/feature-package-topology.mjs`, `featurePackageDigestRoute`: when every stale non-mutable entry is of
   class `result`, the route text now leads with the agent-run reconcile (read the plan with `continuity-result-bootstrap-plan`; when
   `preview.requiredAuthority` is "agent" run its `reconcileCommand` as printed: "agent-run, no signature") and names the PO's
   signature only "if the plan also moves an entry of another class" (`requiredAuthority` "po"). Any other gated stale entry
   (acceptance, candidate evidence, ...) keeps the previous paragraph byte-for-byte (the plan then moves more than the Result entry,
   `requiredAuthority` at topology line ~600 yields "po"). The mutable paragraph, the "never edited by hand" paragraph, the
   `Stale digest in ...` head sentence and every `FTP-ARTIFACT-<n>: digest does not bind file bytes` finding are untouched. The
   function's doc comment states the agent-run case. `reconcilePlanIsResultOnly` and `requiredAuthority` are not changed.
2. `plugins/pipeline-core/lib/review-admission-read.mjs`, `readBoundConsumedCriticReceipt`, the `CVL-CRITIC-STALE` refusal: the
   original sentence stays first; it now adds: when only administration and documentation paths changed since the reviewed commit,
   run the Verify again with `--critic-evidence-feature-id <feature>`; a root README change is content by design and needs a new
   Critic round.
3. `plugins/pipeline-core/lib/critic-verify-lifecycle.mjs`, `inspectConsumedCriticEvidenceCarryForward`, the
   `CVL-CARRY-CONTENT-CHANGED` refusal: the original sentence stays first; it now appends `administration.offendingPaths`
   (already returned by `decideCriticEvidenceCarry`), bounded to the first 5 paths and the total count, each path JSON-quoted. It
   states nothing when the decider returned no offending paths (for example another decider code).

## Why

Greenfield blockers 3 and 8 (analysis section A): the stale-manifest text asked the PO for a signature before naming the agent-run
Result-only case, and the two Critic stale refusals named neither the carry flag nor the offending path. The two rules in row 8 do not
disagree: all three readers use ONE closed set (`lib/administration-documentation-paths.mjs`), the root README is outside it on
purpose. `lib/administration-documentation-paths.mjs` is not widened.

## Compared strings

`rg` for every consumer of the changed texts: `featurePackageDigestRoute` is called by `scripts/close-coordinator.mjs` (digest-only
route) and `lib/feature-package-registration.mjs` (`withDigestRoute`), both append the text after an unchanged reason; no reader
compares the route text itself. Neither Critic message is compared anywhere in the plugin or harness: every suite and consumer
matches the codes (`CVL-CRITIC-STALE`, `CVL-CARRY-CONTENT-CHANGED`, `VEP-` prefixed), never the sentences. The route text is pinned by
three suites by regex; all still pass without restatement: `lib/feature-package-topology.test.mjs`
(`attended terminal`, `feature-package-reconcile`, `continuity-result-bootstrap-plan`, mutable-only and append-only cases),
`scripts/close-coordinator.test.mjs` (lines ~608-611: `PO's own signature[\s\S]*attended terminal`),
`scripts/register-feature-package-readback.test.mjs` (line ~337: `feature-package-reconcile[\s\S]*PO's own signature[\s\S]*attended terminal`).
The new Result-only text keeps those words in that order.

## Test-first (QG-04/QG-07)

Cases were added (no assertion changed, none removed; the check test asserts the patch deletes no line of either suite):

- `lib/feature-package-topology.test.mjs`, inside the existing C30I-S7 route block: Result-only stale leads with the agent-run
  reconcile before the signature, names the condition and the plan verb and the reconcile command with its arguments; a second
  gated class stale as well (immutable candidate evidence) keeps the signature-first text.
- `lib/critic-verify-lifecycle.test.mjs`: two new `test()` cases: the stale refusal names the flag, the closed set and the README
  rule and keeps its first sentence; the content refusal names the offending README and not the administration path, and with 8
  offending paths names only the first 5 and states the count 8.

RED against the original code before the first production edit: topology suite 1 of 1 failing (`the agent-run reconcile comes
before the PO signature`); lifecycle suite 30 pass, 2 fail (both new cases, on the missing flag and the missing path). GREEN after.

## Not changed

No decision, code, status or compared string (the two non-literal additions above aside), no `administration-documentation-paths.mjs`, `reconcilePlanIsResultOnly`,
`requiredAuthority`, `close-coordinator.mjs`, `pipeline-state.mjs`, architecture, project or harness file; no new test file.

## Protected paths (the PO applies this patch as the human operator)

`feature-package-topology.mjs`, `review-admission-read.mjs` and `critic-verify-lifecycle.mjs` are kernel-listed / guard-owned
source (analysis rows S3, S4: "yes (kernel path)"). In the clone they are ordinary files. No new first-party import was added, so the
kernel closure is unchanged: `lib/guard-maintenance-window-kernel-closure.test.mjs` run with `node --test` in the clone reports
the 8 base violations (all in other files: `native-goldfish-host-state.mjs`, `po-human-approval.mjs`, `push-prepare.mjs`,
`toolchain-preflight.mjs`, `routine-repair.mjs`, `semgrep.mjs`), GMWKC03 passes, 10 of 11 cases pass.

## Proof (clone `scratch/agent-out/w373/clone`, base 1b2d5e31a; one suite at a time, `scratch/agent-out/test-in.mjs`)

Green: `lib/feature-package-topology.test.mjs` 1/1; `lib/critic-verify-lifecycle.test.mjs` 32/32;
`scripts/register-feature-package-readback.test.mjs` 53/53; `scripts/close-coordinator.test.mjs` 59/59;
`lib/critic-verify-lifecycle-route.test.mjs` 13 pass, 1 skipped, 0 fail; `lib/critic-evidence-carry.test.mjs` 18/18;
`scripts/verify-evidence-producer.test.mjs` 63/63. The check of this patch (4 cases) is green against the real HEAD.

Suites NOT run by this slice: `scripts/close-path-e2e.test.mjs`, `scripts/session-critic-finalizer.test.mjs`,
`scripts/check-critic-skip-coverage.test.mjs`, `scripts/pipeline-state.test.mjs` and the other importers of the three files; they only
match the codes. There is no separate `review-admission-read` suite (`rg --files` for the stem finds only the module); the stale refusal is covered by the
lifecycle suite (`recordCriticVerifyLifecycle` reaches it). Also green: `scripts/pipeline-state-rebind-mutable.test.mjs` 9/9. The topology
suite is run by `harness/scripts/verify.mjs`, so Verify runs the new S3 cases. Line counts are unchanged in `review-admission-read.mjs`
(1,654, one line edited) and small in the other two (670, 425); `architecture/boundary-policy.json` names none of the three. The Coordinator runs the full set.

## Not proven / open

- The patch also carries the added test cases (two existing registered suites), so its file list is the three sources plus those two
  suites; the briefing's check text listed only the three sources while allowing added cases to an existing suite. The check test in
  this directory accepts exactly those five files.
- Verify, Critic review and PO acceptance are not run.
