# w542 — the one-writer, worktree-isolation and single-entry-list rules stated once (candidate 33, T6 rest)

Applies on the stacked chain at its current head (base: the applied chain of chains L and M). PO decision of 2026-11-20: of the three open T6 points only the wording is built; no hook, guard, generator or runtime behaviour changes, no new refusal.

## What it changes

- `plugins/pipeline-core/skills/pipeline-start/references/workflow-dispatch.md`:
  - "Fan-out is the default" gains a paragraph **One writer per message**: a write dispatch is one Agent call per message; fan-out is several messages, each with one Agent call; read-only scouts may share a message; independent read-only tool calls are sent together. It states what the code really does and no more: each dispatch start takes the session registry lock, a start refused because a sibling start still holds it after the bounded wait consumes nothing and is sent again alone (`native-goldfish-host-state.mjs`); the parallel reminder and the `slice-queue.mjs wave` instruction state the same limit; no hook refuses two Agent calls in one message as such.
  - A paragraph **Worktree isolation is not the default** (tightened from the existing sentence, not duplicated): disjoint scopes use the host-commit route in the shared tree; an isolated worktree or clone only for overlapping scopes or self-committing slices; when used, expected path and SHA, the containment check before any `checkout --detach`, start from the LOCAL `origin/HEAD`. It carries the sentence that making isolation the default is open and decided by the PO after the Claude worktree probe was measured.
  - The existing hard-stop paragraph about the single-entry `git worktree list` is given a bold lead-in and tightened; the same rule as before.
- `docs/adr/0102-the-main-session-is-reminded-to-work-in-parallel.md`: one added section "Clarifications of 2026-11-20" (the decision text is untouched).

## Checks

- `greenfield-machine-output-and-skill-budget.test.mjs` (reads workflow-dispatch.md): 14 of 15 pass. The one red case, `each lazy reference stays under its per-file byte bound`, names `happy-path.md` (34343 B over 32768 B), a file this patch does not touch; `workflow-dispatch.md` is 31057 B, under the 32768 B bound. Pre-existing, outside this write scope.
- `critic-round-cap-and-delta-scope-are-not-enforced.test.mjs` (stale-count sweep over workflow-dispatch.md): 12 of 12 pass on the final text.
- `native-goldfish-host-state.test.mjs` (case NGHSK14 pins workflow-dispatch.md): 91 of 91 pass, run against the first text version; the later correction changed only the One-writer paragraph, and the NGHSK14 paragraph is byte-unchanged. Not rerun on the final text.
- `workflow-writer-preflight.test.mjs` only matches a schema name `pipeline.workflow-dispatch.v0`, not the file text; not run.
- No suite pins the ADR text (`rg -l 0102` shows an unrelated hash, an `ADR-0102` id in an architecture-baseline fixture and the like); not run.
- Enforcement facts read: a dispatch start retries the registry lock within the admission deadline; a start still refused consumes nothing and is sent again after the running start has settled. No refusal keyed on the number of Agent calls per message was found in the three named files or the hooks.
- `w542-dispatch-rules-wording.check.test.mjs`: patch non-empty, touches only the two files, `git apply --check` on the repository.

## Not changed / not proven

- CLAUDE.md, every script, hook, lib, test and policy are untouched; CLAUDE.md already states the worktree rules and the text is consistent with it.
- The open question of worktree isolation as the default is not answered.
- Criterion binding: AC-108 is the closest existing accepted criterion; the PRD and the Spec are unchanged.
- The full Verify run and Critic review were not made.
