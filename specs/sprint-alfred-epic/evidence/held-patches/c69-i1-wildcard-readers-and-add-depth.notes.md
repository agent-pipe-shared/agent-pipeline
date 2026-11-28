# c69-i1 — the three readers that still rejected the last-segment `ownedPaths` wildcard accept it, and `slice-queue add` measures the serial depth over unfinished slices (candidate 69, bundle I1)

Applies on the repository state `1f78392a57976f060bd488697f36c7bb805e8ba1` PLUS the already delivered held patch c69, because it edits the same files. The patch is the delta `1f78392a57976f060bd488697f36c7bb805e8ba1..HEAD` of the working clone `c69-i1` and does NOT apply to the plain repository HEAD: apply the held patch c69 first, then this one (`apply --check` on the integration clone `c69-int`: exit 0).
Criterion binding: AC-239 is the closest existing accepted criterion; the PRD and the Spec are unchanged.
Source: the notes of bundle D14 (`c68-d14-module-split-and-production-ratchet.notes.md`, item 3, "Readers that do NOT accept the new form") and of bundle D17 (`c68-d17-slice-bundling-and-serial-depth.notes.md`, partial item 5).

## Item status

| # | Item | Status | Files | Cases |
| --- | --- | --- | --- | --- |
| 1 | `critic-split` ownership accepts a last-segment wildcard | green | `lib/critic-split.mjs` | `critic-split.test.mjs` 3 new cases (C69 I1 (1)) |
| 2 | Size budgets measure files owned through a wildcard | green | `lib/architecture-fitness-core.mjs` | `architecture-fitness.test.mjs` 1 new case |
| 3 | A wildcard `publicContracts` entry is a glob | green | `lib/architecture-fitness-evaluators.mjs` | `architecture-fitness.test.mjs` 1 new case (present and absent) |
| 4 | `slice-queue add` counts only unfinished slices in the serial depth | green | `scripts/slice-queue.mjs` | `slice-queue.test.mjs` SC33 (count pin 33 -> 34) |

## What it changes

- **1. `matchLength` (critic-split).** After the existing `dir/`, `dir/*`, `dir/**` prefix branch and the exact comparison (both unchanged), a pattern that contains `*` is decided by `pathMatchesPattern` imported from `architecture-module-inventory.mjs`; there is no second matcher. A wildcard match scores the pattern length (no `+1`): it is more specific than the prefix of its own folder (`lib/critic-*` is 12, `lib/*` is 4), and an exact path (`length + 1`) still beats it at equal length. The rest of the specificity rule (longest wins, ties by module id) is untouched.
- **2. `evaluateSizeBudgets`.** A pattern whose last segment holds a `*` and which was not stripped of `/*` or `/**` lists the files directly in its directory part (one `readdirSync`, no recursion, a missing folder is skipped) and keeps those `pathMatchesPattern` accepts. The existing per-file `resolveModuleForPath` check afterwards still decides ownership, so the longest pattern wins and a file owned by a longer pattern of another module is not counted for this one.
- **3. `evaluateContractPresenceFreshness`.** A last-segment wildcard entry is a glob (like `/*`): `missing-contract` when no file in its folder matches, nothing more when one does (no non-empty-file check, as for the other globs). `dir/*`, `dir/**` and plain entries behave as before.
- **4. `add` serial depth.** `add` now learns which slices are done the way `wave` does: `deriveStatus(flags, loaded)` (the same dispatch-record reader, `evidence/dispatch-record-<id>.json`, terminal and not a hand-back) and marks those slices, and the already cancelled ones, `terminal` before calling `sliceSerialDepth`, for the depth before and the depth after the new slice. No state field was added and no file is read that `wave` does not read. The refusal stays in `add` only; the library's `SQ-SERIAL-DEPTH` warning is unchanged. `add` admits neither `--evidence-dir` nor `--session`, so it reads the default `evidence/` of the working directory and no ledger (`wave --evidence-dir <other>` can therefore disagree with `add` about what is done). A queue of the other schema (`pipeline.slice-queue.v2`, item queue) keeps the old computation: its `deriveStatus` route needs the governed integration readback and is not exercised by `add`; this is a deviation from "the way `wave` does" for that schema and is not proven either way.

## RED before the fix (clone, original code)

- `critic-split.test.mjs`: tests 24, pass 22, fail 2. Both wildcard cases: `two heavy files in two groups must split on Round 1` (actual false, expected true; the wildcard module owned nothing, both files fell into one group). The exact-path control case passed on the original code.
- `architecture-fitness.test.mjs`: tests 81, pass 79, fail 2. Size case: `overBudget` was `[]`, expected the `lib/critic-a.mjs` row. Contract case: `missing-contract` for `lib/critic-*` (outcome `finding`, expected `pass`).
- `slice-queue.test.mjs`: tests 34, pass 33, fail 1. SC33: `SQ-SERIAL-DEPTH ... adding D makes the queue run 4 slices one after the other (cap 3): A -> B -> C -> D` although A, B and C were done.

## GREEN (clone, final state)

`critic-split.test.mjs` 24/24, `architecture-fitness.test.mjs` 81/81, `slice-queue.test.mjs` (scripts) 34/34, `slice-queue.test.mjs` (lib) 43/43, `critic-lifecycle-admission.test.mjs` 24/24, `critic-dispatch-preflight.test.mjs` 139/139, `guard-maintenance-window-kernel-closure.test.mjs` 1/1, and as an extra `critic-split-merge.test.mjs` 15/15. `architecture-boundary-check.mjs --root <clone>`: pass, 0 violations. Production files: `critic-split.mjs` 622, `architecture-fitness-core.mjs` 635, `architecture-fitness-evaluators.mjs` 707, `slice-queue.mjs` 738 lines. The check file of this bundle: 2 cases, green on the real checkout.

## Failure classes covered

- Wildcard readers (class: a reader that compares an `ownedPaths` or `publicContracts` entry as an exact path): the three readers the D14 notes named. The cases cover the wildcard alone, the wildcard against a `lib/*` prefix (longest wins), the `lib/critic-*.mjs` extension form, a neighbour in a subfolder that the wildcard must not own, and an exact path against a prefix (unchanged rule).
- Done-blind depth (class: one reader of the serial depth that ignores the done state): the `add` verb. `validate` (the CLI verb, no dispatch records read) and the library validation warning are not part of this change; they measure over the queue's own `terminal` flag as before.

## Not changed / not proven

- `architecture-module-inventory.mjs` and the boundary check are unchanged; `pathMatchesPattern` is the only matcher.
- `critic-split.mjs` `matchLength` keeps its prefix branch, which matches any depth below `dir/` for `dir/*` (the shared matcher takes direct children only). That difference predates this change and was not touched ("keep the existing forms byte-for-byte").
- The `validate` CLI verb and the library's `SQ-SERIAL-DEPTH` warning still count done slices (they never read dispatch records). Only `add` and `wave` do. Making `validate` read records would change a read-only verb; not briefed.
- `add` on a v2 item queue keeps its old depth computation (see item 4); not probed.
- The ACCEPTED `add` still prints the `SQ-SERIAL-DEPTH` warning in the very case this change fixes (measured: queue A, B, C done, `add D --depends-on C` exits 0 and its `warnings` still carry "the queue runs 4 slices one after the other (cap 3)"). The cause is the shared `commit()`, which validates without terminal ids for every verb; widening it would change every verb's warnings and was not briefed. Only the refusal follows the done state.
- `lib/critic-split.mjs` gains its first import of `architecture-module-inventory.mjs` (read-only, no write API; `critic-dispatch-preflight.test.mjs` D216A pins the import closure of the module as write-free: 139/139 green).
- No machine-written evidence file exists: the checks were run through the clone's `test-in.mjs`, not through `capture-evidence.mjs`.
- A wildcard in a `publicContracts` entry is checked for presence only, not for non-empty content.
- `slice-queue.test.mjs` count pin `33` was raised to `34` for the one new case (SC33); no existing case was changed.
- Not run here: Full Verify, the integrated suite and the Critic review (Coordinator-owned).
