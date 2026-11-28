# c70-a — a consumed, untracked resume hint no longer stops a signature ceremony's clean-tree check (candidate 70)

Applies on the chain at the candidate 69 stamp. Criterion binding: AC-264 is the closest existing accepted criterion; the PRD and the Spec are unchanged.
Origin: greenfield finding G2 (Antigravity run of 2026-11-28): `po-approval-request` refused with `these uncommitted files are not the Pipeline's own (project/resume-hint.json)` for a hint the Pipeline wrote itself and had already consumed.

## What it adds

- `lib/pipeline-owned-files.mjs`: `isConsumedUntrackedResumeHint(root, deps)` (read-only predicate: regular non-link file, strictly `??` untracked, a consumption receipt matches) and `discardConsumedUntrackedResumeHint(root, deps)` built on it. The receipt reader already lives in `lib/resume-hint.mjs`, so no lib to scripts import edge exists.
- `scripts/finish-feature-support.mjs`: `discardConsumedUntrackedResumeHint` keeps its name, signature and behaviour as a thin wrapper over the lib function; the C55 case of `finish-feature.test.mjs` is unchanged and green.
- `scripts/po-approval-request.mjs`: `observeCleanCandidate(repoRoot, deps)` discards a consumed, untracked hint before the dirty-tree read and prints one stderr line saying so. A tracked or unconsumed hint stays dirty and foreign.
- `cleanTreeRemedy`: when the only dirty file is an untracked, unconsumed `project/resume-hint.json`, the remedy says it is a resume hint that has not been consumed yet and names `resume-hint.mjs inspect`, `consume --session-id <id>` and `discard`.

## RED and checks

RED (before the production edit), in the clone: `commit-pipeline-owned.test.mjs --test-name-pattern=C70-A` gave 2 of 4 failing on missing behaviour (the consumed hint still refused with `these uncommitted files are not the Pipeline's own`; the unconsumed hint printed no new remedy); the other two (tracked, widening) are controls that pass before and after.
GREEN: `commit-pipeline-owned.test.mjs` 21 of 21; `finish-feature.test.mjs` (C55 filter) 161 of 161; `push-prepare.test.mjs` 102 of 102; the check test of this slice.
One justified test correction after implementing: the first regex expected the verb `consume` before `inspect`; the criterion only requires both verbs named, so the regex now follows the remedy's natural order (inspect, then consume).
New cases in suite `commit-pipeline-owned.test.mjs` (the Elephant registers them): `C70-A: the signature request's clean-tree check discards a consumed untracked resume hint and proceeds`, `C70-A: an unconsumed untracked resume hint still refuses and the remedy names the consume and inspect verbs`, `C70-A: a tracked resume hint is never discarded, even with a receipt, and refuses as a foreign change`, `C70-A: the discard never widens: another dirty file next to a consumed hint still refuses`.

## Not changed / not proven

- `scripts/push-init.mjs` (about line 242) and `scripts/push-prepare-cli-support.mjs` (`checkWorkingTreeClean`, about line 93) are NOT changed: they do not discard before a status read; they build a precondition check with an injected status reader (`deps.gitStatus`), and the push candidate binds every file by design. To apply the same discard they would call `discardConsumedUntrackedResumeHint(root)` before their `git status --porcelain` read (push-init line 242; support line 94), at the cost of a tree mutation inside a read-only precondition report. Decision left to the Elephant; they still use `pipelineOwnedRemedy`, which stays null for a lone hint.
- The remedy's `consume` needs a session id the person chooses; the hint's consumption is by design the bootstrap's step, not this check's.
- The stderr line is not asserted by a test (it would need a stream capture); the discard itself is.
- The full Verify and the boundary and ratchet checks were not run in the clone.
