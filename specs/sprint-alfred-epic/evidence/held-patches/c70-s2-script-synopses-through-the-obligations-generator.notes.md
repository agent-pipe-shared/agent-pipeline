# c70-s2 — script synopses through the obligations generator, pinned to each script, and `--root` for dispatch-record-write (candidate 70, G6)

Applies ONLY on top of C70 waves 1 to 7 and the ADR-0056 T1 addendum (the patch is the delta 86b0e0a98..HEAD of the clone; it does not apply to the real checkout before them; `apply --check` on the C70 integration clone: exit 0). Criterion binding: AC-264 is the closest existing accepted criterion; the PRD and the Spec are unchanged.
Origin: Antigravity greenfield 2026-11-28 (intake G6): eleven avoidable exit-2 calls from flag differences such as `--root` against `--repo-root` and a missing `--expect-sha256`.

## What it adds

- `harness/scripts/generate-agent-obligations.mjs`: a data list `SCRIPT_SYNOPSES` and a section `## 10. Script synopses` after section 9, one line per script (13 lines, at most about 340 characters each). Each line was read from the script's own usage text and argument parser, in the support file where the script keeps them (`onboarding-init-cli-support-1.mjs`, `dispatch-briefing-support-1.mjs`, `finish-feature-support.mjs`, `push-prepare-cli-support.mjs`, the `pipeline-state-c34-*.mjs` handlers; `slice-queue.mjs` declares its flags without dashes in its `VERBS` table). Scripts: pipeline-start-preflight, onboarding-init, prepare-dispatch (goldfish, `critic-round prepare|close`), dispatch-briefing build, wait-host-commit, slice-queue (all verbs), land-wave plan|apply, agy-native-integrate plan|apply, dispatch-record-write, routine-repair run heal, finish-feature, push-prepare, pipeline-state (set-phase, approve-push).
- `templates/prompts/agent-obligations.md` and the vendored `plugins/pipeline-core/templates/prompts/agent-obligations.md`: regenerated (generator, then `node harness/scripts/generate-vendored-canon.mjs`), never edited by hand. Nothing else in the generated output changed.
- `plugins/pipeline-core/lib/pins/agent-obligations-synopses-match-the-scripts.test.mjs` (new): for every synopsis line the named script exists, and each flag and each verb of the line occurs in the script read together with its transitive relative imports (`--flag`, or the bare quoted `"flag"` for a table without dashes). Four cases, including a drift case: a misspelled flag, an unknown verb and a bad flag in a second form each fail.
- `plugins/pipeline-core/scripts/dispatch-record-write.mjs`: `--root` is an exact alias of `--repo-root` with the same validation (`parseArgs`); both spellings together are accepted only with one value, a repeated spelling or two different values are refused (`usage`). The usage text names `--root` and says `--repo-root` is the same flag.
- `plugins/pipeline-core/scripts/agy-native-integrate.mjs`: the printed record-writer hand-over spells `--root`.
- Tests: `dispatch-record-write.test.mjs` new case DRW48 (alias, both spellings, refusals; corpus count 47 to 48); `goldfish-host-commit-recover.test.mjs` extended in the existing wave-landing case: the landed `next` carries `--root` and no `--repo-root`, and the plan-to-apply hand-over carries `--expect-sha256 <planSha256>` (the digest was already carried; now pinned).

## Registration for the Elephant

- New test file `plugins/pipeline-core/lib/pins/agent-obligations-synopses-match-the-scripts.test.mjs` needs a Verify suite entry (`harness/verify-suites.json` is a protected path) and an inventory row.
- `dispatch-record-write.test.mjs` is an existing suite with a case-count assertion (now 48).

## Scope deviation (one text left as it was)

The briefing asked for `CRITIC_ADDENDUM_COMMAND` in `dispatch-record-write.mjs` to spell `--root`. That text is also spelled `--repo-root` by files outside the write scope, and tests compare them: `close-coordinator.mjs` (two texts, one pinned equal to the constant by `dispatch-record-write.test.mjs` DRW42), `lib/review-admission-read.mjs` (its own constant), `critic-dispatch-preflight.test.mjs` and `push-init.test.mjs` (own copies of the string). Changing the constant alone turned DRW42 red (`close-coordinator.mjs must spell the same command`). It was left at `--repo-root` (still accepted). The follow-up needs those files added to a scope: the constant, `close-coordinator.mjs`, `review-admission-read.mjs` and the two tests. The runbook `implement-path.v1.json` and the skill texts `critic-review/references/coordinator-course.md` and `close-feature/SKILL.md` also still say `--repo-root`; they work unchanged.

## RED and checks

RED (before any production edit), in the clone: the pin file failed 2 of 4 on missing behaviour (`## 10. Script synopses is missing from agent-obligations.md`; the two drift cases passed as controls); `dispatch-record-write.test.mjs` failed on the new alias case (`usage: dispatch-record-write.mjs --repo-root <path> ...` thrown for `--root`). The recover test extension was not run RED on its own (it asserts the old `--repo-root` text is gone, which the code showed before the edit).
GREEN in the clone: pin file 4 of 4; `generate-agent-obligations.test.mjs` 23 of 23 (unchanged, no edit); `dispatch-record-write.test.mjs` 48 of 48; `goldfish-host-commit-recover.test.mjs` 28 of 28; this check test.
`generate-vendored-canon.test.mjs` 6 of 9: AC-1, AC-1b and AC-7 are red only for `plugins/pipeline-core/docs/adr/0056-push-approval-mode.md`, which is stale against the ADR-0056 T1 addendum already in the clone base (pre-existing, not touched by this patch; running the vendoring generator wrote that file too, and it was put back because it is outside the write scope). The vendored `agent-obligations.md` is current. After the C70 chain is applied, `node harness/scripts/generate-vendored-canon.mjs` clears it.
Line counts: all touched production files stay below 1000 (generator about 450, `dispatch-record-write.mjs` about 282).

## Not changed / not proven

- `critic-round` is not a script of its own: its synopsis is inside the `prepare-dispatch.mjs` line (`critic-round prepare|close`).
- `pipeline-state` is covered for `set-phase` and `approve-push` only (its parser has no usage text beyond the verb list; `approve-plan` and the rest are left out). `pipeline-start-preflight` has no usage text; its line shows the one flag its parser reads (`--role`).
- The pin proves a flag or verb occurs as a literal in the script and its imports; it does not prove the flag belongs to that verb (slice-queue's flags are per verb), nor that required flags are required.
- Full Verify, boundary and ratchet checks were not run in the clone.
