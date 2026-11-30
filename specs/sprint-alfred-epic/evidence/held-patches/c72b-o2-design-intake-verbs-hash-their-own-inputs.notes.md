# c72b-o2 — the intake verbs hash their own inputs, a stale spec pin names its re-pin verb, create-adr binds first

Applies AFTER candidate 72 and the C72b guard-run fix (the patch is a delta on that state; it does not apply to a checkout without them). The criterion binding is AC-264, the closest existing accepted criterion; the PRD and the Spec are unchanged.
Source: the live 070_15 run findings of 2026-11-30 (toil items, Claude and Codex).

## What it changes

- Intake capture: the printed Claude `textFileApplyAction` of `intake-capture-apply` no longer carries `--text-file-sha256 <placeholder>`, and its guidance no longer sends the agent to `sha256sum`. The CLI already computes the file's SHA-256 itself and checks an explicit `--text-file-sha256` when one is given; both stay accepted and a mismatch is still refused (unchanged `readIntakeMaterialReference`). `intake-design-questions-apply` already took `--answers-file` without a digest and `--answers-json` inline; unchanged.
- Spec pin: after a spec edit the PRD's `technical-spec-sha256` comment is stale and `bootstrap-bind-plan` refuses with `KICKOFF-PROMOTION-PRD-SPEC-MARKER-MISMATCH`. The CLI edge now appends the existing re-pin route to that refusal (`intake-spec-marker-plan`, then the `intake-spec-marker-apply` action it prints). No new verb or argv shape was needed: that pair already rewrites exactly the one marker line and nothing else.
- `create-adr.mjs`: the `next` text of a new proposal is now ordered as Step 1 (bind: `bootstrap-bind-plan`, then its apply action, skipped when already bound) before Step 2 (edit the draft, `--refresh`, bind into the design package).
- Pinned by three new cases in `plugins/pipeline-core/lib/project-onboarding-v3-answers-file.test.mjs` (7 of 7 pass; the three new ones were red at the base).

## Not changed / not proven

- `existingFileApplyAction` still prints a digest placeholder (an existing user file is deliberately digest-bound); `--from-design`'s `next` text in `create-adr.mjs` is unchanged.
- Follow-ups outside the write scope: `plugins/pipeline-core/lib/claude-intake-prompt-capture.test.mjs` lines 243-249 and 265 pin the old digest-carrying `textFileApplyAction` and the `sha256sum` guidance, and `plugins/pipeline-core/lib/claude-intake-prompt-capture.mjs` line 40 (`INTAKE_TEXT_FILE_POINTER`) still names `sha256sum`: that test is red with this patch until updated together. The mismatch message itself lives in `onboarding-continuity-c34-6.mjs` (not in write); naming the verb at the CLI edge was the in-scope route.
- Only the answers-file suite was run; the full Verify and the claude-intake-prompt-capture suite were not run.
