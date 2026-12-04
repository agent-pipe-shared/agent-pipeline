# c75-b — a Critic shard retry carries `attempt: 2` and replaces its first attempt; every repair names the running runner's route; an aborted round releases with its outputs (candidate 75, R-1)

Applies on the C75 chain like any other held patch; it also applies on the current HEAD (`git apply --check` exit 0, because the one file GW-16 touched, `critic-split-merge.mjs`, is edited outside the GW-16 lines).
Source: report item R-1 and the PO tile of 2026-12-02 on section I of the C75 intake. Criterion binding: AC-264 is the closest existing accepted criterion (fresh bounded attempt under its unchanged Spec text); the PRD and the Spec are unchanged.

## What the patch does, link by link of the cascade

| Link (greenfield 070_15, Antigravity) | Result |
|---|---|
| `critic-round close` stops `CSM-CHILD-OUT-OF-SCOPE` and offers the grant | GW-16 (clone base, not in the current HEAD) already named both routes by runner (the repair-route assertions of `critic-split-merge.test.mjs`). New: where the packet's own runner is readable (`packet.json` `route.runner`), the merge names ONLY that runner's route; on Codex and Antigravity no grant and no resume message appear, the route is the declared retry. Case `C75-B R-1 the packet merge names only the repair route of the packet's own runner ...`. |
| the grant refuses `agent-counter-missing` | No longer offered on a runner without a per-agent counter (above). `dispatch-budget-grant.mjs` already names the Codex/Antigravity route in that refusal and its own suite is outside the write scope, so no test-first case was possible; unchanged. |
| a fresh Critic for the same entry is refused `CSM-CHILD-DUPLICATE` | A retry declares a counter in its scope marker: `scope:<entryId> attempt:2 ...` (`lib/critic-split.mjs`: `declaredAttempt`, `splitRetryMarker`, `supersedeEarlierAttempts`; the existing attribution already accepts text after the marker, and the Source return seals the verdict). Exactly ONE return with the highest declared counter above 1 replaces every other return of its entry, on any runner and with no child identity needed. No declaration, or two returns at the same counter, stay `CSM-CHILD-DUPLICATE` (the shopping ban is not lifted). A declared retry that is itself unusable is refused as unusable and names `attempt:3`. Refusal texts of the unusable and duplicate classes name the exact marker. |
| the discarded attempt must stay visible | The merged verdict's `trajectory_evidence` gets `superseded attempts: entry <id> (the declared attempt N replaces its earlier attempt, which stays in the packet as evidence)`, derived from the SURVIVING return alone, so the finalizer's re-derivation gives the same verdict. The merge stdout lists `supersededAttempts`. The superseded Source return files are never touched. |
| the finalizer must agree | `session-critic-finalizer.mjs` wraps `deps.readSplitSourceReturnsFn` in `settleSplitReturns` and then `supersedeEarlierAttempts`, the SAME order the merge script uses, so the origin gate's duplicate check sees the surviving returns. Cases `C75-B R-1 a declared attempt 2 of another child replaces a USABLE attempt 1 ...` and `C75-B R-1 the merge script and the finalizer settle unusable returns before the declared counter ...` (unusable, unusable declared attempt 2, plain usable: merged and finalized). |
| `critic-round close --release` refuses `CRR-RELEASE-HAS-OUTPUT` | The release no longer refuses on outputs: it parks the whole packet (outputs included, never deleted) and reports `keptOutputs`; the plain close without `--release` still recovers an output. The release note and the `CGB-CONFLICT` repair say "if the prepare then refuses SCF-PARTIAL-ROUND-FULL-REPEAT, add --confirm-full-round" and promise nothing more (a released unchanged range stays `SCF-RANGE-ALREADY-ADMITTED` for another packet, existing case "C33A PR-2"). Existing case `C72-K1 CGB-CONFLICT` restated. |
| the next form gave `RR-ARGS` | `RR-ARGS` is the code of `routine-repair.mjs` (outside the write scope); the release now works, so no in-scope text sends anyone to that form. Not reproduced as a case. |
| `critic-round prepare --confirm-full-round` without `--delta` gives `PREP-ARGUMENT` | The flag now works on a plain round: it writes `confirmFullRound: true` into the admit request (what `SCF-PARTIAL-ROUND-FULL-REPEAT` asks for, formerly a hand edit of the scratch request); the identical rerun line after an evidence commit keeps it; `SCF-PARTIAL-ROUND-FULL-REPEAT` and `skills/critic-review/SKILL.md` (step on released rounds) name the flag. `--delta-input` and `--commit` still belong to `--delta`; their refusal prints the exact working delta form. |

## Existing cases restated (written justification, QG-04)

- `session-critic-finalizer.test.mjs` "C72-K1 CGB-CONFLICT": its first half asserted `CRR-RELEASE-HAS-OUTPUT`; the PO tile (the release keeps the outputs as evidence, it does not refuse on them) changes exactly that, so it now asserts the release, `keptOutputs: 1` and the parked capture. The no-output half is unchanged.
- `prepare-dispatch.test.mjs` "C73 G5 AG7b": the lone `--confirm-full-round` leaves the list of flags that need `--delta` (PO tile); the other two stay refused and the case asserts the exact form in the refusal.
- `critic-split-merge.test.mjs`: helper `packetFixture` takes two more optional arguments (`returns`, `runner`); existing callers unchanged.
- Added assertions in existing cases: the rerun line keeps `--confirm-full-round` (`prepare-dispatch.test.mjs`, commit-required case), the full-round-repeat refusal names the flag (`session-critic-finalizer.test.mjs`, "C33A PR-2").

## New case ids

`critic-split-merge.test.mjs`: `C75-B R-1 a declared later attempt replaces ...`, `C75-B R-1 the packet merge takes a declared retry of a runner without child identity ...`, `C75-B R-1 the packet merge names only the repair route of the packet's own runner ...`. `session-critic-finalizer.test.mjs`: `C75-B R-1 a declared attempt 2 of another child replaces a USABLE attempt 1 ...`, `C75-B R-1 the merge script and the finalizer settle unusable returns before the declared counter ...`. No case list of these suites was found under `harness/`, `docs/` or `project/` (only the registration in `harness/verify-suites.json`, unchanged: no new file).

## RED before the change (clone runs; quoted)

- `critic-split-merge.test.mjs`: 3 of 20 failed on missing behaviour: `the shared pure counter reader exists` (actual `undefined`), the packet merge answered `CSM-CHILD-DUPLICATE` for a declared retry, the Antigravity message still named `dispatch-budget-grant ... SendMessage`.
- `session-critic-finalizer.test.mjs` (first batch): 2 of 165: `supersededAttempts` undefined; `CRR-RELEASE-HAS-OUTPUT` returned for the release with an output (expected `ready`). Second batch, against the patch's first state: 2 of 166 failed: the full-round-repeat refusal did not name `--confirm-full-round`, and the ordering case was refused `SCF-SPLIT-MERGE: CSM-CHILD-OUT-OF-SCOPE ...` by the finalizer while the merge script had merged it.
- `prepare-dispatch.test.mjs`: 1 of 94: the refusal still read `... add --delta or remove them`. The rerun-line assertion was written with the same batch as the other review fixes; its RED run was not captured separately.

## GREEN (final clone state)

Clone commit 5b2bd6671 (the state the saved patch was written from): `critic-split-merge.test.mjs` 20/20, `critic-split.test.mjs` 26/26, `critic-round.test.mjs` 23/23, `prepare-dispatch.test.mjs` 94/94, `session-critic-finalizer.test.mjs` 166/166 (unfiltered, run alone, its result read before the commit); the check test of this patch 3/3; `save-patch` printed `apply --check on repo: exit 0`.

## Follow-up outside the write scope (guard command catalogue, owned by another dispatch)

`plugins/pipeline-core/lib/guard/command-catalogue-core.mjs` `sanctionedPrepareDispatchRoundArgs` (lines 678-704) admits `critic-round prepare` only as the delta shape: line 684-685 returns false without a `--` check command, and line 697 `flags === null || !flags.switches.has("--delta") ...` returns false without `--delta`; the switch list at line 695 is `["--delta", "--commit", "--confirm-full-round"]`. The plain form this patch makes useful is `node <plugin-root>/scripts/prepare-dispatch.mjs critic-round prepare --root <root> --spec <spec> --base <ref> --candidate <full commit id> --model-id <id> --effort <effort> --confirm-full-round` (no `--delta`, no `--`, no check command). Whether another guard rule already admits that plain form was not measured; if it refuses `--confirm-full-round`, the catalogue needs a plain-shape branch that admits that one extra switch.

## Not changed

- `lib/critic-source-return.mjs` (`settleSplitReturns`), `session-critic-finalizer-cli-support.mjs` (duplicate refusal text), `runner-switch.mjs` and `critic-packet-release.mjs` are outside the write scope; they read a superseded record as a duplicate pair when they summarise a packet. `supersedeEarlierAttempts` (after `settleSplitReturns`) is the one function to call there.
- The Critic briefing generators that print the scope marker (`critic-dispatch-preflight.mjs` and others) are outside the write scope: the retry marker reaches the fresh Critic through the repair text; the first attempt keeps the plain `scope:<entryId>`.

## Not proven

No run on a real Antigravity or Codex Critic round (the evidence is the suites with Antigravity-shaped records and a `packet.json` carrying the runner). The full Verify was not run. No capture or RED evidence files were written into the real checkout (outside the write scope). A Critic that omits the declaration leaves the pair a duplicate, which is the safe direction.
