# c73 S4b — a Critic round reaches its reviewer without repeated evidence and delta paperwork

Criterion binding: AC-264 is the closest existing accepted criterion (a fresh bounded attempt under its unchanged Spec text); the PRD and the Spec are unchanged.
Applies on the stamped C72b candidate (`ad02876ef`); touches only the 14 files named in the check test. Source: greenfield runs 2026-11-30 (070_15, all three runners).

## What it adds

- **Item 1, missing guardrails.** Measured: the guardrail list of a diagnostic is decided by exactly two inputs of the producer, `--base` (it derives the required list over `base..candidate`) and each typed `--guardrail`; a re-run without the preflight's `--base`, or with another base, or under an evidence name that already exists (`CDI-OUTPUT-EXISTS`, evidence is never overwritten), repeats the refusal.
  - `critic-diagnostic-evidence.mjs` (lib): `CDI-GUARDRAILS` now carries `missingPaths` (required, absent or held with another digest) and `heldPaths`.
  - `critic-dispatch-preflight.mjs`: the `CDP-EVIDENCE-MODE` refusal names what the diagnostic lacks and what it holds, says the list is decided by `--base <exact base>`, and says a repeat needs a new `--log` and `--out` name. Details gain `missingGuardrails` and `heldGuardrails`. The file stays at 999 lines.
- **Item 2, delta skeleton.** The path skeleton the verb writes for an absent input file now also takes the id of a changed source path from the architecture map (`module-<module id>`, the map's own resolver), after the ids an earlier round of the course registered. The answer carries `prefilled` (provenance per path) and `unmappedPaths`; when every path resolves it says only the two judgment fields remain, otherwise it names the paths it cannot map.
- **Item 3, one ordered list.** `critic-round prepare` adds `nextActions` (ordered, additive to `status` and `rerun`): a `commit-required` stop lists the commit (exact paths and the one command the preparation already derived) and then the identical prepare; a `CDP-EVIDENCE-REQUIRED` stop lists evidence, the commit it will ask for, and prepare.
- **Item 4, split merge and delta driver.** `critic-split-merge --packet` answers `pending` (exit 3, `CSM-CHILD-PENDING`, the entries named) for a child with no Source return when no Critic of the packet returned without a record; `critic-round close` reads it as one typed refusal (`runCriticSplitMergeForRound`). `critic-delta-round` validates the whole command line and the whole input file in one run (every problem listed in `problems`) and answers `--help`; `critic-split-merge --help` already existed and is pinned again.
- **Item 5, `goldfish-host-commit-recover`.** The usage leads with `plan --root ...` then `apply --root ... --expect-sha256 <planSha256>`; an unknown verb, a missing `--root` and a bad flag print those two lines. The hand-back file is read as the worker's final message (fenced JSON, bare JSON or text); plan names the form (`handbackForm`) and apply passes the bare JSON of a fenced block to the record writer. A stop with a refused hand-back (`NGHF-RETURN-*`, `NGHR-*`) is named by plan (`handbackRefusal`: code and repair) and an apply with a stale digest then refuses as `GHCR-HANDBACK-REFUSED` with that repair.

## Measured, stated, not built

- **In-script commit (item 3).** The preparation already derives the one owned commit command (`commit-pipeline-owned.mjs --agent`, taken only when its dry run covers exactly the paths). `prepare-dispatch.mjs` is documented as never committing, and a commit by the preparation would be a new authority of that verb; it is not built. The command and the exact paths are in `nextActions`.
- **Producer carry-over (item 1).** Making the producer take the required guardrails from the accepted earlier diagnostic needs `lib/critic-diagnostic-producer.mjs` and `scripts/critic-diagnostic-evidence.mjs`, outside the write scope: follow-up (the derivation sits at producer lines ~165-171, `baseRef` only).
- **First-call refusal (item 2).** The input file's two judgment fields (`coordinatorImpactConfirmed`, `impactAmbiguous`) stay the Coordinator's judgment (D223, `DELTA_JUDGMENT_FIELDS`): a tool never fills them, so the first call cannot register a request without them. What changed is that the skeleton is complete for every path it can map and the refusal names only what is left. The `module-<id>` ids are deterministic names from ownership, listed with their provenance; they are never registered silently (the registration still reads only the file the Coordinator completed).
- **Fenced hand-back in the writer.** `dispatch-record-write.mjs` (outside the write scope) reads a hand-back that starts with a brace as JSON and anything else as text; recover therefore unwraps a fence itself.

## Checks

Run one at a time in the slice clone with `scripts/clone-slice/test-in.mjs`, final state: `goldfish-host-commit-recover` 37 of 37, `critic-split-merge` 17 of 17, `critic-delta-round` 32 of 32, `critic-diagnostic-evidence` (lib) 48 of 48, `register-feature-package-readback` 67 of 67, `critic-dispatch-preflight` 151 of 151 (full run). Related suites outside the slice: `prepare-dispatch` 78 of 78, `critic-round-recovery-walks-the-real-chain` 4 of 4, `critic-course-consumer-chain-walk` 30 of 30. The check test of this patch passes (3 of 3).

Red because they pin the old behaviour (files outside the write scope, to be adjusted in a follow-up, not weakened here): `scripts/session-critic-finalizer.test.mjs` 161 of 164, the three reds being the packet-route cases that expect `CSM-CHILD-MISSING` on stderr for a child that has not returned yet (lines near 3233, 3377 and 3519; cases C33-FR3, C21B, C33A). They now see `pending` (exit 3, stdout) for that state, as item 4 requires.

## Not changed / not proven

- Not proven: the full Verify; a live Critic round of a greenfield run; the guard catalogue admission of the new two-line usage text (no argv shape changed).
- The cause of the `GHCR-PLAN-DIGEST-MISMATCH` seen on Claude was not reproduced; the hand-back refusal is named by its stop-failure code, and the digest seals the stop-failure record.
