# C70 D — the commit-time stage-0 check admits the close's own `.gitleaksignore` append and nothing else of that file

Patch against `plugins/pipeline-core/lib/stage0-commit-footprint.mjs`, `plugins/pipeline-core/lib/critic-evidence-carry.mjs` and two test files. Source of the finding: held patch `c70-c-close-commit-forms-pass-the-installed-hooks` (its "Defect found" section and its `todo` case).
Criterion binding: AC-264 is the closest existing accepted criterion (fresh bounded attempt under its unchanged Spec text); the PRD and the Spec are unchanged.

**Order: this patch is a delta on C70 wave 1 (A, B, C and the case-completion row).** It does not apply to the real checkout until that wave is applied first (`git apply --check` on the real HEAD exits 1 by design; on the C70 integration clone it exits 0). The check file therefore only asserts that the patch exists and names exactly the four files below.

## What it does

The close stages `.gitleaksignore` when its postimage stop wrote an ignore line (`plugins/pipeline-core/scripts/finish-feature.mjs:766`). After a close no feature is active, so the installed commit-msg hook refused the close commit with `GIT-03-STAGE0-PRODUCT-PATH-NO-FEATURE` (`touches the product path ".gitleaksignore" while no feature is active`). The file suppresses secret-scanner findings, so it is NOT exempted as a whole.

1. `lib/critic-evidence-carry.mjs`: the byte-level append rule of `isEvidenceIgnoreAppend` moves, with the same checks in the same order, into one pure exported function `isGitleaksIgnoreAppend(beforeBytes, afterBytes, isEvidencePath)` (Buffers and string work only; no fs, no git, no new import). The function adds three fail-closed guards the carry did not need: both arguments must be Buffers, the predicate must be a function, and any thrown fault answers no. The path shape moves into `isEvidenceIgnorePath(path, featureIds = null)` (the existing `EVIDENCE_IGNORE_PATH` regex plus `administrationDocumentationClassOf`, which still vetoes Critic-export paths and rejects malformed or climbing paths). `isEvidenceIgnoreAppend` keeps its entry checks (status A/M, mode 100644, regular old mode, blob reads) and calls the two. The carry's behaviour is unchanged: its existing cases pass unmodified.
2. `lib/stage0-commit-footprint.mjs` (commit-time path only): `stage0CommitFindings` drops the exact root entry `.gitleaksignore` from the counted entries only when the new `stagedGitleaksIgnoreAppendAdmitted(projectDir)` says the staged change is exactly that append. It reads `git diff --cached --raw -z --no-renames --no-abbrev -- .gitleaksignore` (status A or M, new mode 100644, old mode 000000 or 100644, exactly one entry), then `git cat-file blob :.gitleaksignore` (staged bytes) and, for a modification, `git cat-file blob HEAD:.gitleaksignore`, each bounded (10 s, 2 MiB) and run from the project root with the hook's own environment, so a partial commit (`git commit -F <file> -- <paths>`, which is how the close commits) is judged on the temporary index Git hands the hook, not on the shared index. The path predicate is `isEvidenceIgnorePath(path)` with no feature list (after a close no feature is active; the content-v1 digest still binds path, rule, line and column). Any other change of the file (a source-path entry, a rewritten or removed line, a comment, a legacy or blank line, no final newline, an executable file, a deletion, a Critic-export or climbing path), any unreadable state and a missing `projectDir` leave `.gitleaksignore` a product path exactly as before. `isStage0ExemptPath` (the Edit-time tripwire rule) and `isStage0CommitExemptPath` are untouched.
3. Tests: slice C's `todo` case is a normal case and green; refused cases added (see the case row).

Static import: `stage0-commit-footprint.mjs` now statically imports `critic-evidence-carry.mjs`, which the tripwire hook also loads through its existing import of the footprint module. The carry's own imports are unchanged and it is already a kernel file, so the kernel closure gained no entry (see "Not proven" for the one closure violation that already exists).

## RED (inside the clone, before the first production edit)

The slice C `todo` case was turned into a normal case with content-v1 lines (the fixture mirrors the writer: the old fixture wrote `{"x":0}` lines, which are not the writer's shape and could never be an append of ignore entries), plus the new cases; the hook suite then ran `tests 54, pass 51, fail 3`. The three failing cases were the accepted ones (the refusal cases already passed, as they pin unchanged behaviour):

```
✖ CMI028 C70-D close commit with the .gitleaksignore line the close adds (finish-feature.mjs:766) commits with no active feature
✖ CMI029 C70-D close commit appending evidence lines to an existing .gitleaksignore (an earlier source entry stays as it was) commits with no active feature
✖ CMI035 C70-D close commit: the commit-time check reads the content Git commits for the listed paths, not the shared index
  AssertionError [ERR_ASSERTION]: BLOCKED (agent-pipeline commit-msg): a stage-0 commit outside the ADR-0101 fast-path bounds.
    - GIT-03-STAGE0-PRODUCT-PATH-NO-FEATURE: a `Dispatch: stage-0 (elephant)` commit touches the product path ".gitleaksignore" while no feature is active in Pipeline State (GUARD-DEVPLAN-NO-ACTIVE-FEATURE, ADR-0119). Repair: start a feature or a `mini` first ...
    actual: 1, expected: 0,
ℹ tests 54  ℹ pass 51  ℹ fail 3  exit 1
```

No RED evidence file was written in the real checkout.

## GREEN (final state, inside the clone)

- `plugins/pipeline-core/lib/critic-evidence-carry.test.mjs`: `tests 25, pass 25, fail 0` (exit 0).
- `plugins/pipeline-core/scripts/commit-msg-hook-install.test.mjs --private-tmp`: `tests 54, pass 54, fail 0, skipped 0` (exit 0).
- `plugins/pipeline-core/hooks/guard-el01-tripwire.test.mjs`: `tests 1, pass 1` (the tripwire loads the footprint module).
- `specs/.../c70-d-...check.test.mjs`: `tests 2, pass 2` (in the real checkout).
- `apply --check` of the patch on the C70 integration clone: exit 0.

## Suite case-completion rows (the Elephant registers them)

- Suite `plugins/pipeline-core/scripts/commit-msg-hook-install.test.mjs`: 46 -> 54 cases (54 pass, 0 todo, 0 fail; before: 45 pass, 1 todo). The slice C todo case `CMI028` is the same id, now a normal case; its title prefix changed from `C70-C` to `C70-D` and its fixture lines from `{"x":n}` to content-v1 lines (nothing else in the clone pins the old title). New ids (titles beginning `C70-D`): CMI029 (append to an existing file), CMI030 to CMI033 (refused: an appended entry naming `src/app.js`, an earlier entry rewritten, an earlier entry removed, an appended comment line), CMI034 (the other shapes: legacy line, Critic export, climbing path, document outside the evidence, no final newline, executable mode, a new file holding a source entry), CMI035 (the check judges the content Git commits for the listed paths, not the shared index), CMI036 (neither path rule exempts `.gitleaksignore` as a whole; the tripwire rule is not widened). The in-suite count guard moved from 46 to 54.
- Suite `plugins/pipeline-core/lib/critic-evidence-carry.test.mjs`: 23 -> 25 cases, two new, both titled `C70-D` (the shared byte rule; the evidence path predicate).

No new lib module (the pure function lives in `critic-evidence-carry.mjs`), so there is nothing to register in the architecture map or the inventory. File lengths: `stage0-commit-footprint.mjs` 182, `critic-evidence-carry.mjs` 364, `critic-evidence-carry.test.mjs` 555, `commit-msg-hook-install.test.mjs` 896 lines (all at or below 1000).

## Failure class covered

The finding is one instance of "a close-written file is refused by a commit-time check that the writer's own commit meets". Covered in this dispatch: the three other close-adjacent staged forms of the same file (first file, append to an existing file, partial commit through a temporary index) and the refusal side of the same file (source entry, rewrite, removal, comment, legacy line, blank line, Critic export, climbing path, no final newline, executable mode, non-UTF-8 bytes, a throwing predicate in the pure function). Other close-written files were proven by slice C and are not re-covered.

## Not changed / not proven

- `.gitleaksignore` is not added to any exempt set; `isStage0ExemptPath` and `isStage0CommitExemptPath` return `false` for it (pinned by CMI036). The Critic carry admits nothing it did not admit before.
- The commit-msg hook core (`lib/commit-msg-hook-install-core.mjs`) is unchanged; it still passes only the numstat and the project directory, so the byte read lives in `stage0CommitFindings`.
- Not proven against a captured run of the real close: the fixture stages the writer's file set with synthetic content and the writer's message shape, as in slice C; `finish-feature.mjs` itself was not run. A merge or rebase commit that stages the file is outside the stage-0 path.
- A file with CRLF line endings is refused (a trailing carriage return fails the content-v1 shape), the same as in the carry.
- `plugins/pipeline-core/lib/guard-maintenance-window-kernel-closure.test.mjs` is red on the C70 integration clone before and after this patch with the same single violation (`lib/pipeline-owned-files.mjs` imports `./resume-hint.mjs`, which is not in `NEVER_LIFTABLE_KERNEL_PATHS`); this patch adds none. Left untouched: out of the write scope.
- The DoD line "the patch applies to the real HEAD" contradicts the briefed chain-slice facts (the patch is a delta on C70 wave 1); the check follows the facts and does not run `git apply`.
