# c69-i4 — a narrow historical exception kind for the in-place invariant rewrite of one verify-suites row in commit ba1ee7a33 (candidate 69, item I4)

The patch is the delta `d606887927f3292368642e04230560bfe1a5b728..51b00a9dcd00493a880eb686c924726a0712774b` of the clone `scratch/agent-out/c69-i4`, whose base `d6068879` is the repository state plus the already delivered held patch `c69b` (briefing wording: the repository HEAD after candidate 68B plus the C69 patches R1, I2, I1, I2B, R2A and R2B, applied chain). Apply `c69b` first, then this patch (`git apply --check` was run against the integration clone `scratch/agent-out/c69b-int`, exit 0; per the briefing it is expected not to apply to the bare repository HEAD, which was not measured here).
Criterion binding: AC-239 is the closest existing accepted criterion; the PRD and the Spec are unchanged. Decision: PO tile 2026-11-28 ("enge Ausnahme": narrow, unsigned, historical).

## What

The C68 Full Verify reported `verify-suite-append-history-check` red: `harness/scripts/check-verify-suite-append.mjs` answered `{"ok":false,"code":"VSA-PRIOR-ENTRY-CHANGED","detail":"ba1ee7a33ced60a1d48772e595615a04af0c9340"}`. Measured from git (not assumed): that commit (parent `c20789b27`, registry 595 -> 596 rows) changed exactly one prior row, `module-slice-proposal-tests`, and only its `invariantPinned` text (a middle clause replaced, so not a prefix extension; no case-list change), and inserted one row, `design-size-budget-tests`. No existing exception kind admits that.

Changes (all inside the five files named for this slice; two of them were not needed):

| Item | Status | Change |
| --- | --- | --- |
| 1 kind | done | `harness/scripts/check-verify-suite-append.mjs` (618 -> 710 lines): sixth kind next to the five existing ones. Entry schema `pipeline.verify-suite-invariant-rewrite-entry.v1` with exactly: commit, parent, preimageSha256, postimageSha256 (registry bytes), name (the row), oldInvariantSha256, newInvariantSha256 (sha256 of the old and the new invariant text, which must differ), owner `Elephant`, signed `false`, reason (contains `unsigned`, `historical` and `2026-11-28`, at least 40 characters). Exported pure witness `evaluateInvariantRewrite`: digests and commit/parent must match the entry; every prior row survives in order; inserted rows are admitted; exactly one row differs, it is the named row, it differs only in `invariantPinned`, and old and new text hash to the entry digests; duplicate name/file in the postimage is refused. Nothing is derived from a pattern: the entry binds one commit, its parent and the bytes. |
| 2 typed codes | done | `VSA-INVREWRITE-SHAPE` (malformed entry, fewer rows after, unparsable registry), `-AUTHORIZATION` (commit, parent or a registry digest differs), `-PRIOR-ENTRY-CHANGED` (a prior row dropped, renamed, moved to another file or reordered), `-ROWS` (zero or more than one changed row), `-ROW-CHANGED` (wrong row, a second changed field, wrong old or new text digest), `-ENTRY` (duplicate name or file), success `VSA-INVREWRITE-VERIFIED`. |
| 3 wiring | done | recovery-file key `invariantRewrites` added to the exact-shape check (a list of exactly one entry, like `testFileMoves`; a malformed or longer list voids the whole recovery file, fail closed as before); `readInvariantRewrites` + `bindInvariantRewrite` (entry must be committed and unmodified at HEAD, commit/parent must be the real first-parent pair, the witness re-run on the real bytes); one more branch in the history walk that accepts a commit only when its id AND both registry digests equal the bound entry. |
| 4 recovery data | done | `harness/verify-suite-history-recovery.json`: key `invariantRewrites` with one entry for `ba1ee7a33ced60a1d48772e595615a04af0c9340` (parent `c20789b274b99f5a17bce3d5e0353f66a496f8f4`), the real digests computed from `git show <parent>:harness/verify-suites.json` and `git show ba1ee7a33:harness/verify-suites.json` (pre `1c4e3f93...`, post `2ddfc379...`; old invariant `db493b27...`, new invariant `dbb6da0f...`). |
| 5 tests | done | six cases in `check-verify-suite-append.test.mjs` (607 -> 776 lines), see below. |
| 6 policy files | not needed | `plugins/pipeline-core/lib/verify-suite-append-policy.mjs` and its test are unchanged: the ordinary append contract stays as strict as before; the exception lives only in the history check, like the other five kinds. |

## Cases added (`verify-suite-append-history-tests`, file `harness/scripts/check-verify-suite-append.test.mjs`)

1. `evaluateInvariantRewrite admits one row that differs only in invariantPinned, with inserted rows`.
2. `evaluateInvariantRewrite refuses a wrong digest, commit or parent, a second changed field, a second changed row and every other difference with a typed code` (wrong pre/post digest, wrong commit, wrong parent, bytes not matching, second changed field `nonOverlapNote`, changed `file`, an added field, a second changed row, no change, wrong old/new text digest, wrong name, dropped row, reordered rows, duplicate identity, signed/owner/extra key/schema/short commit, a reason missing `unsigned`, `historical` or the PO decision date, missing reason).
3. `full history traversal admits the one recorded invariant rewrite and nothing else` (recorded passes; unrecorded, a second unrecorded rewrite and a second changed field stay `VSA-PRIOR-ENTRY-CHANGED`).
4. `a recorded invariant rewrite is refused when an entry value is wrong or the recording is uncommitted`.
5. `a malformed invariant-rewrite list voids the recovery file (fail closed as before)`.
6. `the recorded invariant rewrite is bound to the one real commit and the real repository passes the history check` (the real repository: the recorded entry is the one for `ba1ee7a33`, `signed` false, and `checkVerifySuiteAppend` on the repository root is ok).

The existing five kinds' cases are unchanged and stay green (suite total 33 = 27 earlier + 6 new).

Case-completion row: the `verify-suite-append-history-tests` row currently has NO `caseCompletion` policy, so no case-id list needs extending; the Elephant has nothing to register for this suite.

## RED before the implementation (clone, original code)

`harness/scripts/check-verify-suite-append.test.mjs` with the new cases only: tests 33, pass 29, fail 4 (the two refusal cases that pass on the original code only because refusal is the old behaviour). The four failures were the missing-behaviour cases: both `evaluateInvariantRewrite` cases (the export does not exist on the original code), the history-walk case (`AssertionError: {"ok":false,"code":"VSA-PRIOR-ENTRY-CHANGED","detail":"5f828dbc..."}`, the unrecorded rewrite is refused) and the real-repository case (`actual: undefined, expected: 1`, no `invariantRewrites` entry exists). Also RED on the original code: `node scratch/agent-out/run-in.mjs scratch/agent-out/c69-i4 harness/scripts/check-verify-suite-append.mjs` printed `{"ok":false,"code":"VSA-PRIOR-ENTRY-CHANGED","detail":"ba1ee7a33ced60a1d48772e595615a04af0c9340"}`, exit 1.

## GREEN

- `node scratch/agent-out/run-in.mjs scratch/agent-out/c69-i4 harness/scripts/check-verify-suite-append.mjs`: `{"ok":true,"code":"VSA-HISTORY-APPEND-ONLY-RECORDED-RESTORATION","checked":112}`, exit 0.
- `node scratch/agent-out/test-in.mjs scratch/agent-out/c69-i4 --test-timeout=600000 harness/scripts/check-verify-suite-append.test.mjs`: tests 33, pass 33, fail 0, exit 0.
- `node scratch/agent-out/test-in.mjs scratch/agent-out/c69-i4 --test-timeout=600000 plugins/pipeline-core/lib/guard-maintenance-window-kernel-closure.test.mjs`: tests 1, pass 1, fail 0, exit 0.
- `node --test --test-timeout=600000 specs/sprint-alfred-epic/evidence/held-patches/c69-i4-verify-suite-invariant-rewrite-exception.check.test.mjs`: tests 2, pass 2, fail 0, exit 0 (the patch exists and is non-empty; it touches only the briefed files).

## Not changed / not proven

- `harness/verify-suites.json` is untouched; no existing exception kind was widened; no row was added or registered.
- The real-repository case and the history check need the full git history of the repository (they read first-parent history since the TP-13 introduction); a shallow clone cannot run them.
- The witness proves only that the one named row's `invariantPinned` text changed to a text with the recorded digest. It does not judge whether the new text is semantically equal or stronger than the old one; that was the PO's tile decision for this one historical commit.
- The real-repository case and `check-verify-suite-append.mjs` pass only once the recovery entry is committed at HEAD: on an applied-but-uncommitted tree both are red by design, because the bind compares the recovery file against its HEAD copy (a worktree-only edit never unlocks an exception). The held-patch application must therefore be committed before that check is run.
- Reach check: outside the five files the exception kinds are mentioned only in `docs/operating-tools.md` (one table row for `scripts/record-test-file-move.mjs`), `scripts/record-test-file-move.mjs` (the recorder of the one `testFileMoves` entry) and the path allowlist of `harness/scripts/check-reference-paths.mjs` (an entry for the old path named in the move record). None enumerates the kinds, the recovery-file keys or the typed codes, and the new entry names no repository path, so none needs a change. In the clone `check-reference-paths.mjs` reports one finding, `CHANGELOG.md:477` (`project/consumer-verify.mjs`), which is unrelated to this change and was left untouched.
- The exception is single-use by design (a list of exactly one entry); a further rewrite in another commit needs a new, separately decided kind or list extension.
- Verify, independent Critic review and PO acceptance remain with the Coordinator.
