# c73-fc — the six reds of the C73 pre-export run are green

Chain slice: the patch is the delta on the c73-int2 head (`13dd726b1`) and does NOT apply to the plain checkout. Apply c73-int2 head `13dd726b1` first, then this patch (`save-patch` printed `apply --check on scratch/agent-out/c73-int2: exit 0`; an exit 1 against the real repository is expected). Commit hashes differ between applications, so commits are cited by subject.
Criterion binding: AC-264 is the closest existing accepted criterion (fresh bounded attempt under its unchanged Spec text); the PRD and the Spec are unchanged.

## What

1. `check-reference-paths.test.mjs` 'the real repository passes': the two findings were example paths in comments of `lib/guard/devplan-shell-lane.mjs` (lines 377 and 386: `docs/x.mjs`, `docs/x.sh`). Reworded to descriptions that are not repo-relative script references; meaning kept. 13/13.
2. `c73-wiring-follow-ups.test.mjs` G7d: the happy-path table cell had been trimmed by C73 FA (the clause "Codex runs no PreToolUse hook for `spawn_agent`" is already stated in step 3 of the same file). The capability cell in `plugins/pipeline-core/config/runner-capabilities.json` (the file the pin reads; it is not under `skills/`) was trimmed to the identical text. happy-path.md untouched, byte budget untouched. 10/10.
3. `analysis-run-command-admission.test.mjs` ARA003: pin follows the code. S1/S1b make every interpreter run of a project script meet the product-write gate, so a run OUTSIDE the admitted analysis-run shape now emits the opaque-execution and opaque-script-write candidates besides the forced script candidate. The ARA003 intent (the admitted shape is exempt, empty candidate list) still holds and is asserted unchanged; the three non-admitted cases now assert the exact five-candidate list. 3/3.
4. and 5. `resume-hint consume|query --root <root>` without `--session-id` is admitted by design: C73 G7e (`G7e-2` in `lib/guard/c73-guard-follow-ups.test.mjs`, command-catalogue line 381) asserts exactly this shape as admitted, so it is NOT a regression and the briefing's "restore the refusal" cannot be met without turning G7e-2 red. Pins `K152C016` and "only exactly inspect --root is admitted" follow the code: the no-session shape moves from the refused set to the admitted assertions (also added to `K152C015` through the real draft lifecycle), and the resume-hint pin gains a still-refused `consume ... stray` shape. Every other refused shape stays refused. 17/17 and 4/4.
6. `codex-isolated-critic-protected-preimage.v1.json`: the pinned `rawSha256` of `templates/prompts/critic-review.md` bumped `0d8dd888...` to `2a1d5ef2...`. The template change is intended: G6 commit (`e5c3343f0`) added closing item 7 "Verdict block" (verified in the diff). The plugin copy `plugins/pipeline-core/templates/prompts/critic-review.md` carries the same 10 added lines. Previous bumps edited this json too (S6 `4a706919e`). 1/1.

## Not changed

- `resume-hint.mjs` and the guard modules: no product regression was found, so no product code besides two comments in `devplan-shell-lane.mjs`.
- `happy-path.md` and its byte budget.

## Not proven

- Two files outside the briefing's change list were edited because the reds trace to them: `plugins/pipeline-core/config/runner-capabilities.json` (item 2, the pin's real source) and `plugins/pipeline-core/scripts/codex-isolated-critic-protected-preimage.v1.json` (item 6, the pinned digest). The Coordinator should confirm this is accepted.
- Suites reading runner-capabilities.json other than G7d (`module-inventory.test.mjs`) and the full Verify were not re-run. Critic review and PO acceptance are pending. Not registered in verify-suites (check file is a plain held-patch check).
