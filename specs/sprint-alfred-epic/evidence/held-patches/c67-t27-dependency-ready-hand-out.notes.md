# c67-t27 — the slice queue hands out each slice as soon as its own dependencies landed (candidate 67)

Applies on the candidate 66x chain (base 390c4f822). Row T27 of `specs/sprint-alfred-epic/plans/c66-toil-sweep.md`: about two minutes were lost per wave because the guidance told the orchestrator to dispatch a wave and wait for all of it. The scheduler was already dependency-ready per call (`readyAndLive` in `lib/slice-queue.mjs`); the barrier lived in the guidance text only.

Criterion binding: AC-175 is the closest existing accepted criterion; the PRD and the Spec are unchanged.

## What it changes

- `scripts/slice-queue.mjs`: the `finish` verb result carries `nowReady`: the slices that are ready after the finish and list the finished slice in `dependsOn`, each as the same wave member the `wave` verb returns (id, title, scope, tier, agent type, probe, briefing ref). A slice with two dependencies appears only on the finish that completes its dependencies. `[]` when the finish released nothing.
- The `wave` instruction now says: dispatch every listed slice now; after each `finish`, dispatch the slices in its `nowReady` at once without waiting for the rest of the wave; call `wave` again only to recover the full picture. The one-write-dispatch-per-message and `defer` wording stays.
- `skills/pipeline-start/references/workflow-dispatch.md`: the wave-barrier sentence is replaced by the same rule, keeping the limits (one write dispatch per message, never two heavy suites at once).
- `scripts/slice-queue.test.mjs`: two new cases (chain A->B plus independent C: finishing A gives `[B]` with the dispatch hint while C runs, finishing C gives `[]`; a two-dependency slice appears only on the second finish); the pinned instruction assertion is restated in place (the old "Dispatch every slice" and "same turn" assertions stay, two assertions for the new sentences are added); the corpus count pin goes from 28 to 30.
- `lib/slice-queue.mjs` is not changed by the patch (the scheduler already worked per call).

## Checks

- RED before the edit (clone): `slice-queue.test.mjs` 27 pass, 3 fail (the two new finish cases: `nowReady` undefined; the restated instruction assertion).
- GREEN after: `scripts/slice-queue.test.mjs` 30 of 30; `lib/slice-queue.test.mjs` 40 of 40.
- Patch check test: `c67-t27-dependency-ready-hand-out.check.test.mjs` (applies to the real HEAD, touches only the four named files).

## Not changed / not proven

- The queue file format and the `cancel` verb are untouched.
- `nowReady` lists only the members the wave planner admits (scope overlap, self-commit or protected limits can still hold one back); `wave` recovers the full picture.
- `nowReady` is computed from the same dispatch-record evidence `wave` uses: a dependency counts as landed when its dispatch record says so, not by the ledger event alone.
- No full Verify run and no live multi-agent run.
