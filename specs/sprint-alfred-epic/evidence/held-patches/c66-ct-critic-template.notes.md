# c66-ct — Critic template: plain reads use Read/Grep/Glob; an orchestrator-attested record is graded by host witness (C66 greenfield findings F10 and F9)

**Apply order: this patch is a delta on the held patch c66b (the clone was based on the repository plus c66b). It does NOT apply to the real checkout until c66b is applied first**
(`git apply --check` against the real HEAD fails; against the c66b state it passes).
Criterion binding: AC-175 is the closest existing accepted criterion; the PRD and the Spec are unchanged.
Source: `specs/sprint-alfred-epic/plans/c66-greenfield-timesinks-plan.md`, section 'Greenfield 070_10 reports', rows F9/F10 (PO answers 2026-11-25) and the scoping note on F9.

## What it changes

- **F10.** `templates/prompts/critic-review.md` (usage step 4, the tool grant) gains one sentence: plain reads of repository files use Read, Grep and Glob, not composed Bash (the closed shell grammar refuses composed reads and each refusal spends budget).
- **F9.** A new paragraph after the Re-Critic delta rule: on ANY round, when the runner has no host witness for a child's writes (Antigravity today), valid `Dispatch:` trailers plus an orchestrator-attested record grade `trajectory_verdict` as `consistent` with the attestation disclosed in `trajectory_evidence`.
  On Claude Code and Codex an orchestrator-attested record comes from a recovery commit and keeps its current grading (it still draws a warning). The existing delta-round sentence is untouched; `roles/critic.md` grades are unchanged.
- The vendored twin `plugins/pipeline-core/templates/prompts/critic-review.md` carries the same bytes (sha256sum of both files identical).
- The protected preimage `plugins/pipeline-core/scripts/codex-isolated-critic-protected-preimage.v1.json` entry for `templates/prompts/critic-review.md` is re-pinned to the new raw sha256, taken from `sha256sum` of the file (the digest the preimage test recomputes), not typed by hand. This re-pin is part of the held patch and is applied by the PO with the chain.
- Test: one new case `C66-CT` in `plugins/pipeline-core/lib/critic-briefing-build.test.mjs` asserting both sentences are in the template.

## Checks (clone, one suite at a time)

RED before the first production edit: `critic-briefing-build.test.mjs` tests 12, pass 11, fail 1 (the new C66-CT case: the template lacked the sentence).
GREEN after: `critic-briefing-build.test.mjs` 12/12; `check-vendored-template-sync.test.mjs` 6/6; `codex-isolated-critic-protected-preimage.test.mjs` 1/1 (the re-pin is proven by that test).

## Not changed

- `roles/critic.md` grades, ADR-0099, the Re-Critic delta sentence, the skill copy, any other file pinning the template digest (none found by search beyond the preimage JSON).

## Not proven

- No live Critic run on Antigravity grades a trajectory under the new text; the template text is covered only by the string assertion.
- The patch applies cleanly to the c66b state (`apply --check` on the c66c clone: exit 0), not to the real HEAD alone.
