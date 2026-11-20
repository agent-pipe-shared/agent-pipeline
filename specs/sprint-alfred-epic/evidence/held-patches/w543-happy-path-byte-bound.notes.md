# w543 — shorten the happy-path reference toward its per-file byte bound (candidate 33) — CHECKPOINT, NOT YET UNDER THE BOUND

Applies on the stacked chain at its current head (base: the applied chain). Wording only: no script, hook, lib or test changes; the byte bound is not raised.

## What it changes

- `plugins/pipeline-core/skills/pipeline-start/references/happy-path.md`: 34,343 -> 33,292 bytes (-1,051). Tightened wording in the acceptance paragraphs, the escalation/runbook lead-ins, the push-threat-model note, the module-cut text, the Codex dispatch and Critic text, step 5 of implementation and the gaps list; the signature-mode paragraph and the chat-mode yes lists now point to `close-feature-detail.md` section A (which states the card, the signed content, the stop table and the full yes lists) instead of restating them. Every command, flag, stop code and gate remains.

## Why

Candidate 33 grew the file past 32,768 bytes (acceptance text of the ADR-0106 addendum).

## Checks

- `happy-path-guide-names-only-existing-scripts.test.mjs`: 6 of 6 pass (it pins the self-run paragraph, the hand-back wording and the signing-command sentence byte for byte).
- Not yet run: `onboarding-consent-mark`, `generate-runbook`, `runner-capabilities`, `dispatch-briefing`, `greenfield-machine-output-and-skill-budget`.
- The briefed target (at most 32,200 bytes) is NOT reached: 33,292 bytes, 1,092 over target and 524 over the 32,768 bound, so the byte-bound case is still red.

## Not changed / not proven

- The runner table is pinned row for row to `config` JSON by `runner-capabilities.test.mjs`; it was not touched.
- Wording-only tightening has flattened out (about 100 bytes per edit); the remaining cut needs a content decision (for example moving a whole block to its owner reference), which the briefing forbids.
- Criterion binding: AC-108 is the closest existing accepted criterion; the PRD and the Spec are unchanged.
- The full Verify run and Critic review were not made.
