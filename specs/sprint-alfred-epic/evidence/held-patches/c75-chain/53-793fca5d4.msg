feat(start): C75 AF a grammar card at start, the proof-wait order in the skill, ADR-scoped decisions and an ETA

Claude Windows greenfield 070_15 report V4, V6, V13 (PO tiles 2026-12-03).
lib/grammar-denials-core.mjs generates a compact grammar card (at most 12
lines) from ADMITTED_GRAMMAR_SHAPES; the start preflight's ready envelope,
every Goldfish briefing and every Critic briefing carry it, and what the
guard admits is unchanged. push-approval.md and happy-path.md state the
proof-wait order (signing command in the visible message first, then the
wait in the same turn; a refused wait is reissued unchanged). roles/elephant.md
EL-12 (and its vendored copy) says the Elephant decides detail questions
inside an approved ADR itself, records why and asks the PO only on conflict.
slice-queue report answers queue.progress (done/open and a rough
median-based estimate once two slices finished).

AI-Assisted: true
Dispatch: stage-0 (elephant)
