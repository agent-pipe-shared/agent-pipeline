# C70 I2: the Critic verdict sidecar gets a name the Source-return file pins never count

Successor of the cancelled C70-I held patch. Criterion binding: AC-264 is the closest existing accepted criterion (fresh bounded attempt under its unchanged Spec text); the PRD and the Spec are unchanged.

## Apply order

The patch is the delta `d0840cb24..HEAD` of the scratch clone `scratch/agent-out/c70-i2`, which starts on the applied C70 chain (waves 1 to 3: A, B, C, G, D, E, A3, H, I, J and their registration commits). It applies only after those are applied; `apply --check` is exit 0 on the integration clone `scratch/agent-out/c70-int` and expected to fail on the real HEAD before that. The check file does not run `git apply`.

## What

- `lib/critic-source-return.mjs`: `CRITIC_SOURCE_RETURN_VERDICT_FILE` is now `"critic-verdict-sidecar.json"` (was `"source-return-verdict.json"`).
- `lib/critic-round.mjs`: the one comment literal of the old name is renamed.
- `lib/critic-round.test.mjs`: the `SIDECAR` constant is renamed.
- No other behaviour change. A search of the clone's `plugins/` for `source-return-verdict` after the change has no hit.

## Why

`session-critic-finalizer.test.mjs` case `G20-72 a child verdict that names no split entry issues nothing; a packet without a split keeps the single source-return.json` asserts that the only file in the packet directory whose name starts with `source-return` is `source-return.json`. The old sidecar name starts with `source-return`, so that pin was red. Elephant ruling: the pin stays untouched, the sidecar is renamed.

## Test-first

RED on the base (before any edit), `session-critic-finalizer.test.mjs`, 150 tests, 149 pass, 1 fail:

```
✖ G20-72 a child verdict that names no split entry issues nothing; a packet without a split keeps the single source-return.json
  AssertionError [ERR_ASSERTION]: Expected values to be strictly deep-equal:
  +   'source-return-verdict.json',
    actual: [ 'source-return-verdict.json', 'source-return.json' ],
    expected: [ 'source-return.json' ],
```

GREEN after the rename (each run via `test-in.mjs` in the clone, exit 0):

- `session-critic-finalizer.test.mjs`: tests 150, pass 150, fail 0
- `critic-split-merge.test.mjs`: tests 16, pass 16, fail 0
- `lib/critic-round.test.mjs`: tests 8, pass 8, fail 0

## Not changed

- `session-critic-finalizer.test.mjs` and every other existing case: untouched.
- Docs or other files naming the old sidecar outside the three files: none found under `plugins/` of the clone; the rest of the repository was not searched (outside the clone scope).

## Not proven

- Only the three suites above were run; no full Verify and no Critic review (Coordinator owns both). The patch was not applied to the real checkout (needs the C70 waves first).
