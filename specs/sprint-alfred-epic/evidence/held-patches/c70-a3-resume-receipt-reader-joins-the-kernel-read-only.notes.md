# c70-a3 — the clean-tree check reads the resume-hint receipt through a read-only kernel module (candidate 70)

Successor of the cancelled C70-A2 (its scope missed the kernel list file and the threat-model document). Correction of slice A (`c70-a-resume-hint-in-every-clean-tree-check.patch`).
Applies on the chain WITH C70 waves 1 and 2 so far already applied (slices A, B, C, G, D, E and their registration commits): it is the delta `53b8e8aba..HEAD` of the clone, saved with `apply --check on scratch/agent-out/c70-int: exit 0`. Against the real repository HEAD it does NOT apply before those slices are; apply them first, then this one.
Criterion binding: AC-264 is the closest existing accepted criterion; the PRD and the Spec are unchanged.

## Why

Slice A made `lib/pipeline-owned-files.mjs` (a never-liftable kernel path) import `RESUME_HINT_PATH` and `anyResumeHintConsumptionReceipt` from `lib/resume-hint.mjs`, which is a writer and not a kernel path. RED, in the clone, before the production edit (`node --test --test-name-pattern=GMWKC01 .../guard-maintenance-window-kernel-closure.test.mjs`):

```
FAIL GMWKC01 NEVER_LIFTABLE_KERNEL_PATHS is transitively closed under first-party relative imports: AssertionError [ERR_ASSERTION]: NEVER_LIFTABLE_KERNEL_PATHS is not transitively closed (1 violation(s)):
plugins/pipeline-core/lib/pipeline-owned-files.mjs imports "./resume-hint.mjs" -> plugins/pipeline-core/lib/resume-hint.mjs, which is NOT in NEVER_LIFTABLE_KERNEL_PATHS
```

Adding the writer to the kernel was ruled out; the read half moves into a new module that imports no write function.

## What it changes

- NEW `plugins/pipeline-core/lib/resume-hint-receipt.mjs` (the Elephant registers it in the architecture map and the inventory): `RESUME_HINT_PATH`, `CARD_DIGEST_RECORD_SCHEMA`, `CONSUMPTION_RECEIPT_SCHEMA`, the staged-digest location constants, `resolvePrivateStateDir`, `readJsonRecord`, `readResumeHintCardDigestWithSource` (the record, where it came from and the private directory), `readResumeHintCardDigestReadOnly` (the same record, never a write) and `anyResumeHintConsumptionReceipt` (now built on the read-only reader). Imports: `existsSync, lstatSync, readFileSync, readdirSync, realpathSync` of `node:fs`, `spawnSync` for the read-only `git rev-parse` that `resolvePrivateStateDir` already made, `node:path`, `./successful-spawn.mjs` (already a kernel path). No write, rename, unlink, mkdir or open-for-write function.
- `lib/resume-hint.mjs` imports these and re-exports every moved exported name unchanged (`RESUME_HINT_PATH`, `CARD_DIGEST_RECORD_SCHEMA`, `CONSUMPTION_RECEIPT_SCHEMA`, `anyResumeHintConsumptionReceipt`). `resolvePrivateStateDir` and `readJsonRecord` were private there and stay unexported from it. `readResumeHintCardDigest` keeps its promotion of a staged pre-git digest, now built on `readResumeHintCardDigestWithSource`: it promotes exactly when `source === "staged"`, a private directory exists and the injected `fs` carries the write functions, as before. The read path is shared; the promotion stays where the writes are.
- `lib/pipeline-owned-files.mjs` imports from `./resume-hint-receipt.mjs`.
- `lib/guard-maintenance-window-kernel-paths-b.mjs`: one entry for `lib/resume-hint-receipt.mjs` beside `pipeline-owned-files.mjs`, with a comment in the file's style.
- `docs/guard-maintenance-window-threat-model.md`, Protected assets: the token `plugins/pipeline-core/lib/resume-hint-receipt.mjs` in the GMWKC03 form, with one sentence that it is read-only and why it is in the kernel.
- `lib/resume-hint.test.mjs`: three new cases (below).

## Promotion check (briefing stop condition)

No caller relies on the staged-digest promotion through `anyResumeHintConsumptionReceipt`. The default `fs` of that function never carried a write function, so the promotion branch never ran for it; every call in the tree uses that default: `lib/pipeline-owned-files.mjs` (`{ rootDir: root }`), `scripts/check-resume-consumption.mjs` (`query = anyResumeHintConsumptionReceipt`, called as `query({ rootDir })`), and the five calls in `lib/resume-hint.test.mjs` (`{ rootDir: root }`). `lib/worktree-lifecycle-cleanup.mjs` only names `RESUME_HINT_PATH` in a comment (no import of the resume-hint module). Tests inject `anyConsumptionReceiptFn`, never an `fs`.

## RED and checks

RED: GMWKC01 as quoted above (the other nine kernel-closure cases were green). The three new cases were written before the production edit; they import the new module, so against the base they cannot load (a load failure, not a missing-behaviour assertion: GMWKC01 is the behavioural RED).
GREEN, each run alone through `test-in.mjs` in the clone: `guard-maintenance-window-kernel-closure.test.mjs` pass 1 of 1 file (all 11 GMWKC cases PASS, GMWKC01 and GMWKC03 included); `resume-hint.test.mjs` 33 of 33 (30 before, 3 new); `commit-pipeline-owned.test.mjs` 21 of 21; this slice's check test.
New cases in suite `resume-hint.test.mjs` (the Elephant registers them): `C70-A3 read-only reader: a staged pre-git digest is returned without any write call, and equals readResumeHintCardDigest`, `C70-A3 read-only reader: with a git directory present it returns the staged record without promoting it; readResumeHintCardDigest promotes and returns the same record`, `C70-A3 read-only module: imports no write function and resume-hint.mjs re-exports every moved name unchanged`.
Failure class covered: any write function reaching the kernel through the receipt reader: the third case asserts the import lines of the new module name no write function and that it never imports the writer; GMWKC01 keeps proving the closure.

## Not changed / not proven

- No kernel-closure case was touched, weakened or re-scoped; no other test or pin counted the kernel entries (none went red from the one new entry).
- `resolvePrivateStateDir`, `readJsonRecord` and the new reader are exported from the new module only; `resume-hint.mjs` does not re-export them (they were private).
- Two tiny helpers (`SHA256` pattern, `validTimestamp`) exist in both modules: the writer still validates delivery and card shapes with them and cannot be imported by the kernel module.
- The inventory, architecture map and `docs/operating-tools`-style registrations for the new module are the Elephant's.
- The full Verify, the boundary and ratchet checks and any Critic review were not run; targeted delivery only.
