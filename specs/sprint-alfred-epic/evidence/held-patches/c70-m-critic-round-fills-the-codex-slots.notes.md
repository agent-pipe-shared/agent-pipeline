# C70 M: critic-round prepare fills the Codex briefing slots MODEL_ID, EFFORT and T1_ASSURANCE like the other runners

Follow-up of C70 K (interpretation (b) of `c70-k-critic-round-verb.notes.md`, taken first). Criterion binding: AC-264 is the closest existing accepted criterion (fresh bounded attempt under its unchanged Spec text); the PRD and the Spec are unchanged.

## Required order

The patch is the delta `4c4e2ae10..HEAD` of the clone `scratch/agent-out/c70-m`, which starts on the C70 integration clone with waves 1 to 4 applied (A, B, C, G, D, E, A3, H, I, J, I2, K, H2 and their registration commits). It applies only after those: `apply --check` is exit 0 on `scratch/agent-out/c70-int` and expected to exit 1 on the real HEAD before that. The check file does not run `git apply`. It needs slice K (`scripts/critic-round-cli.mjs`).

## What

- `lib/critic-briefing-build.mjs` (352 -> 362 lines): new export `CODEX_T1_ASSURANCE_BY_ADAPTER`, a frozen table `{ "session-functional-equivalent": "functional-equivalent-read-only; OS isolation not asserted" }`. The key is the adapter the Codex launch already defaults to (`next.codexCriticLaunch.admitRequestDefaults.route.adapter`, the C34 G4 helper in `prepare-dispatch.mjs`); the value is the sentence the briefing builder already states for the Claude route (now one shared constant) and is the weakest claim the template allows: OS isolation is never asserted, whether the launch route is sandboxed or not. `fillCriticBriefing` takes a new optional `carrier`; with `carrier: "codex"` the `T1_ASSURANCE` slot is accepted, with a value of that table only (anything else: `CBB-FILL-VALUE`). Without `carrier` (the `critic-fill` pointer route) the slot stays `CBB-FILL-UNSUPPORTED-SLOT`, so the existing pointer-route case is unchanged.
- `scripts/critic-round-cli.mjs` (153 -> 170 lines): on Codex, `prepare` looks the assurance up from the route's adapter (`--adapter`, else the launch default) BEFORE any file is written; no entry is the typed refusal `PREP-ROUND-NO-T1-ASSURANCE` (step `briefing`), never a placeholder or a default. It then fills `MODEL_ID` and `EFFORT` from `--model-id` and `--effort` and `T1_ASSURANCE` from the table through `fillCriticBriefing`, writes `<folder>/critic[-<part>].final.md` (stamped like the Claude final file; the draft the admit step lists stays untouched), and the spawn instruction names that file with `placeholders: []`. The fill refusals keep their own code at step `fill` (so `CBB-FILL-EFFORT-MISMATCH` now also applies to Codex, as it did on Claude).
- No change to the finalizer, the admit step, `prepare-dispatch.mjs`, the template, the Source-return hook or the guard.

## Test-first

RED (clone, before the first production edit): `critic-briefing-build.test.mjs` 18 of 19 (the new case fails: `CODEX_T1_ASSURANCE_BY_ADAPTER` does not exist, `TypeError: Cannot read properties of undefined`), exit 1; `prepare-dispatch.test.mjs` 66 of 69, the three failing cases on missing behaviour: `AssertionError: C70-M: the three slots the Codex draft held are filled, none stays named ... actual [ 'MODEL_ID', 'EFFORT', 'T1_ASSURANCE' ]`, `AssertionError: no unfilled slot in the written briefing`, `Expected 'stopped', got 'ready'` (the typed refusal), exit 1.

GREEN (clone, `test-in.mjs`, one suite at a time): `critic-briefing-build.test.mjs` 19 of 19, exit 0; `prepare-dispatch.test.mjs` 69 of 69, exit 0; `critic-dispatch-preflight.test.mjs` 139 of 139, exit 0; the check file 2 of 2 (real repo, exit 0).

## For the Elephant to register

- `prepare-dispatch.test.mjs`: 67 -> 69 (two new cases): `C70-M critic-round prepare on Codex fills MODEL_ID, EFFORT and T1_ASSURANCE: ...` and `C70-M critic-round prepare on Codex refuses with a typed code, before any file or admission, when no assurance source exists for the route's adapter`. One existing case edited, see below.
- `critic-briefing-build.test.mjs`: 18 -> 19: `C70-M the Codex carrier fills T1_ASSURANCE from the closed adapter table only; the pointer route and any other value stay refused`.
- File length: `prepare-dispatch.test.mjs` is 1241 lines (1207 before; already above 1000 with C70 K, the write scope allowed no new test file). Production files: `critic-briefing-build.mjs` 362, `critic-round-cli.mjs` 170.

## One existing case edited (justified)

`C70-K critic-round prepare on Codex: ...` asserted the very behaviour this change removes (`placeholders` equal to `["MODEL_ID","EFFORT","T1_ASSURANCE"]`); the assertion now expects `[]`, and the title lost its clause "the open briefing slots stay named". Its fixture used `--effort high` while the preflight stub's MP-07 rationale names `max`; filling now runs the same `CBB-FILL-EFFORT-MISMATCH` check as on Claude, so its flag and the expected `effortTier` are `max` (the same value `K_CLAUDE` uses). Every other assertion of that case is unchanged. No other existing case was touched.

## Not changed

- `prepare-dispatch.mjs` and its `critic-fill` verb: the pointer route still refuses the Codex slot (a Codex message carries the full text or the Codex pointer message, not the Claude pointer).
- No Codex spawn message is printed (the spawn instruction names the filled file path and arguments only); building the Codex pointer message (`renderCodexPointerMessage`) is a separate step and was not asked for.
- The assurance table has one entry. Another adapter needs its own recorded source; none is invented here.

## Not proven

- No live Codex run: the real `admit` and the real Codex `spawn_agent` were not run; the fill ran over a real generated Codex draft (real briefing build, stubbed preflight steps), the admission is injected as in the K cases.
- Not run: `codex-critic-host*.test.mjs`, `install-agy.test.mjs`, the docs tests and any Verify; checks were run directly with `test-in.mjs`, no evidence file.
- Windows not measured.
