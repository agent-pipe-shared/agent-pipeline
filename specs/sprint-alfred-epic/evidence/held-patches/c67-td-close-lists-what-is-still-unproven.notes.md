# c67-td — the close lists what is still unproven (C67 TD: T11, T22, T29, T24d rubric, one doc line)

Delta `390c4f822..HEAD` of the clone slice `scratch/agent-out/c67-td` (two commits). Applies to the repository HEAD (`git apply --check` exit 0).
Source binding: AC-175 is the closest existing accepted criterion (fresh bounded attempt under its unchanged Spec text); the PRD and the Spec are unchanged. PO tiles of the c66 toil sweep for T20 and T11: warnings only, no new gate.

## What changed

- T11: `stageZeroCommitsWithoutTest` (lib/finish-feature-close-messages.mjs). A first-parent commit of the feature range with the trailer `Dispatch: stage-0 (elephant)` that changes at least one non-evidence path and no test path (a `tests/` or `__tests__/` directory, `*.test.*`, `*.spec.*`, `test_*`) is listed. The close's own `chore(close):` commits and evidence-only commits are never listed. The one-shot close result gets `stageZeroWithoutTest` and one `Warning:` sentence in `message` (closed-local); nothing is refused, a range that cannot be read says nothing.
- T29: `minorsFromOpenChecks` (lib/open-minors.mjs). The checks of the recorded acceptance (the standing check every close names is left out) become open entries `OCHK-<feature>-<8 hex of the text digest>` in the handover block and one backlog item each, written with the open minors before the close commit is read, so they ride in the same commit (the existing `backlog/items/*-open-minor-*.md` pathspec). The item says "manual check ... still pending", not "Critic finding". Idempotent on rerun, the same text twice is one entry.
- T22: `writeReleasedRoundsRecord` returns the path it wrote (or null); the audit request names it as `evidence.releasedRoundsPath`; `collectEvidence` in lib/audit-bundle.mjs has the key, the item `critic-released-rounds` (carried, or gap `UNREADABLE`) and its EVIDENCE_CLASSES / EVIDENCE_ITEMS entry; the README lists it in the Critic section, not under approval evidence.
- T24d rubric: critic-protocol.md hunt item 5 names a test-first delivery without RED proof as a finding to report.
- Doc: close-feature-detail.md line 8 states the WP-9 behaviour (one candidate Verify, reuse only for the same commit, tree and command with the private receipt, reason in `verify.reason`, manifest and security always rechecked).
- Tests (existing registered files only): open-minors.test.mjs 1 case; audit-bundle.test.mjs 1 case; finish-feature.test.mjs 3 cases (stage-0 warning present and absent, released-rounds path written or null, open checks become tracked items through `oneShotClose`).

## RED then GREEN

RED against the original code, before the first production edit (clone output): open-minors 1 of 8 failed (`minorsFromOpenChecks` missing), audit-bundle 1 of 1 `C67-TD` failed (`Audit bundle operation is invalid.`, unknown evidence key), finish-feature 3 of 3 `C67-TD` failed (`stageZeroCommitsWithoutTest` missing, `writeReleasedRoundsRecord` returned `undefined` not null, 0 backlog items for the named check).
GREEN after: open-minors 8 of 8, audit-bundle 61 of 61, finish-feature 148 of 148, shipped-modules-stay-under-the-authority-source-bound 2 of 2, the check file 3 of 3. No existing case was changed.

## Not changed

- T20 (the close warning for a test-first delivery without RED proof) is NOT built: no durable record says a delivery was briefed test-first. The close's dispatch projection keeps only the briefing digest (the text is deliberately not copied, C28e), the host finalizer writes `testFirstEvidence: absent|attested|unverifiable` into the record note of every native host-commit dispatch whether or not the briefing asked for test-first, and the briefing marker block carries no test-first field. A record that would make T20 possible: a boolean (for example `testFirstBriefed`) in the briefing marker JSON and in the dispatch record, written by the briefing builder. Only the Critic rubric line covers it for now.
- The standing open check is not turned into an item. `closeFollowUp`, the acceptance record and the signed card are unchanged.

## Not proven

- No full Verify, no Critic round, no PO acceptance; the Windows paths were not run.
- The T11 test-path rule is a name heuristic (a test kept under another naming scheme counts as no test); T29 reads the checks from the acceptance record, so a handover-less project gets no item (the same condition the open minors already have).
