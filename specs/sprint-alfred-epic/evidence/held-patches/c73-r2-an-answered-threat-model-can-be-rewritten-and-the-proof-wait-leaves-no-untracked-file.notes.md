# c73 R2 — an answered threat model can be rewritten by a typed flag that names the private-identifier rule, and the proof-wait stop marker leaves no untracked file

Applies AFTER `c73-s3-a-shown-signing-command-is-recognised-and-the-one-shot-names-every-prerequisite` (the patch is the delta `72038d892..HEAD` of a chain clone that already holds it; against the bare repository it does not apply, and its check test therefore never runs `git apply`).
Criterion binding: AC-264 is the closest existing accepted criterion; the PRD and the Spec are unchanged. Sources: the S3 follow-ups and AGY 070_15 (passes 20 and 25).

## What

1. `materialize-push-threat-model --rewrite-answers --answers-file scratch/<name>.json` (`scripts/pipeline-state-c34-15.mjs`): calls `rewritePushThreatModelAnswers` for an already answered file and replaces only the writer's own earlier answered block. Refused with its reason, nothing written, for a missing file,
   an unanswered file (it takes the same answers without the flag), a file edited around or inside the block, and invalid answers. The flag takes the answers file and nothing else (not the `--answer-N` flags).
2. A refused set of answers names its rule: an email address or home path prints the category and `PUSH_THREAT_MODEL_PRIVATE_IDENTIFIER_RULE` instead of the generic length text (first-time and rewrite alike).
3. `lib/guard/sanctioned-args-scripts.mjs`: the shell guard admitted only the verb with no arguments (the existing `--answers-file` and `--answer-N` forms are not admitted there; they were not touched). It now additionally admits exactly
   `materialize-push-threat-model --rewrite-answers --answers-file scratch/<existing physical scratch file>`, nothing else.
4. `hooks/proof-wait-stop-check.mjs`: measured cause: the consent-free marker of the non-Claude runners was `.agent-pipeline/.proof-wait-stop-<runner>-<session>.json`, and the onboarding seed `.gitignore` (`PROJECT_IGNORE_SEED`, lib/project-onboarding-v3-c34-1.mjs) ignores
   `/scratch/`, `/evidence/`, the state file and a few named `.claude/` files, but NOT `.agent-pipeline/` and NOT `.claude/.proof-wait-stop-*`. Fix at the source without touching the .gitignore writer (outside the write scope): (a) the non-Claude marker now lives in `scratch/` (ignored by the seed),
   (b) every marker (Claude too) is removed as soon as no proof is pending any more (the wait started or the proof landed), and never on the host's own `stop_hook_active` continuation. The once-per-pending-proof guarantee is unchanged while a proof is pending.
   No other reader of the marker exists (`po-commands.mjs` and `antigravity-stop-hook.mjs` only call or read the check's output); neither file needed a change.

## Cases (added to existing suites, none new)

`hooks/proof-wait-stop-check.test.mjs` C73 R2 (two cases: Codex marker not in `git status` of a seed-ignoring project, removed after the wait, still once while pending, continuation keeps it; Claude and Antigravity marker removed after the wait);
`scripts/push-init.test.mjs` C73 R2 (1) (CLI rewrite and every refusal, rule named) and (2) (guard admission exact). RED run before the implementation: the two stop-check cases failed on the missing behaviour. No existing case was weakened or restated.
Justification of one change to my own new case: the admission case first expected a missing `scratch/` file to be refused by `isPhysicalScratchTarget`, which admits a not-yet-existing path; the guard now also requires the file to exist (tighter), the case is unchanged.

## Not changed / not proven

- Not changed: the consumer `.gitignore` seed. A pending Claude marker (`.claude/.proof-wait-stop-<session>.json`) still shows as untracked while the proof is pending (it is removed afterwards); a seed line `/.claude/.proof-wait-stop-*.json` in `PROJECT_IGNORE_SEED` (lib/project-onboarding-v3-c34-1.mjs ~127-132) is the follow-up that closes it. A project that owns its own `.gitignore` without `/scratch/` still sees a pending non-Claude marker (onboarding already asks for that line).
- Not changed: the existing `--answers-file` / `--answer-N` forms are still not in the shell guard's sanctioned list; whether that is intended was not decided here.
- Not proven: no live Codex or Antigravity Stop ceremony; a fault reading the transcript reads as "nothing pending", which removes the marker and can at worst allow one more block. Full Verify was not run.
