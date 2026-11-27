# c67c S1 — a repeated goldfish-host-commit-recover apply answers already-recovered again (candidate 67C, regression of C67 TN1B)

Edits `plugins/pipeline-core/scripts/goldfish-host-commit-recover.mjs` and `plugins/pipeline-core/scripts/goldfish-host-commit-recover.test.mjs` only. Criterion binding: AC-108 is the closest existing accepted criterion (fresh bounded attempt under its unchanged Spec text); the PRD and the Spec are unchanged.

The patch is the delta `dc229dc8255f67669abec3ef0f6d07d6696f98e4..HEAD` of the slice clone `scratch/agent-out/c67c-s1` (two commits); `git apply --check` against the real HEAD exits 0.

## What it changes

`plan` has a new last source, `settled-pending-aside`. When `--dispatch-id` is given, no live pending state matches it and no `--allowed-path` is given, `plan` reads the binding (dispatch id, candidate commit, allowed paths) of that dispatch, read-only, from the newest `<stamp>-<hex>-settled-pending` directory under `session-authority-abandoned` that holds a pending state of exactly that id (the stamp leads the name and has a fixed width, so the newest sorts last). `readPendingBindings` gained an optional directory argument and is reused for it; no new file, no new import.

With that binding the existing machinery decides: the claimed paths are unchanged in the tree, `findLandedCommit` finds the dispatch's own `Dispatch: <id> (goldfish)` commit between the candidate and HEAD, and `plan` and `apply` answer `already-recovered`, exit 0, nothing written. The result names the source and carries `settledAside` (the aside directory name, no path).

An aside binding never lands anything. If the dispatch's result is not already in the history, the plan is refused with the new code `GHCR-SETTLED-NOT-LANDED` (first refusal), says the dispatch is settled, and names the explicit-flags plan command as the route that still exists. The text says what could not be confirmed (no commit of it since its candidate, or an allowed path edited again since the landing). No digest is printed, so `apply` cannot commit from it.

Without `--dispatch-id` nothing changes: an aside is never picked by itself (`GHCR-NO-SOURCE`). A different dispatch id never uses another dispatch's aside. Explicit flags (`--dispatch-id` plus `--allowed-path`) keep precedence over an aside and stay source `explicit-flags`; but when a retained aside of that dispatch exists, its candidate commit is used as the start of the landed check only (`landedFrom`), so the repeat with the explicit binding (the form the TN1B notes describe; measured RED here as `GHCR-NO-CHANGES` exit 2, so that notes claim was wrong) is answered `already-recovered` as well. Landing behaviour of that route is unchanged: edited allowed paths still make it `ready`.

## Why

C67 TN1B retires the dispatch's registry member after `apply` committed, and that moves the dispatch's pending state aside. The repeat of the command the tool itself printed (`apply --dispatch-id <id> --path <p> --expect-sha256 <sha>`) then found no live pending state and refused `GHCR-NO-SOURCE` exit 2. Full Verify of 2026-11-27 measured it as `native-goldfish-host-stop-pair-tests` case NGSP2R (green on the TN2 slice, red from TN1B). The PO decided (tile 2026-11-27, C67C) that this is a regression of AC-108 to be fixed in the product, so the printed command stays repeatable.

## Tests

Seven cases in `goldfish-host-commit-recover.test.mjs` (`C67C-S1`), built on a real `apply` from the live pending state followed by the aside move the retire performs (pending state plus any stop-failure record still present): (a) the repeated apply with the same arguments and no `--allowed-path` is `already-recovered`, exit 0, source `settled-pending-aside`, HEAD and the aside unchanged; (b) `plan` with only `--dispatch-id` names the aside source and is read-only; (b2) the newest aside holding the id wins over an older one of the same id, an aside of another id is used only for that id, an unknown id is `GHCR-NO-SOURCE`; (c) an aside whose result is not landed is refused `GHCR-SETTLED-NOT-LANDED` by plan and by apply (with and without `--path`), nothing committed, no message file; (d) without `--dispatch-id` an aside is never used (`GHCR-NO-SOURCE`), and explicit flags beside an aside stay `explicit-flags`; (e) the repeat with `--dispatch-id` plus `--allowed-path` after the retire is `already-recovered`, exit 0, HEAD unchanged; (f) after the landing an allowed path is edited again: `GHCR-SETTLED-NOT-LANDED` by plan and apply, the text names the changed-path cause, nothing committed.

RED against the original code (`goldfish-host-commit-recover.test.mjs`): `tests 25 / pass 21 / fail 4 / exit 1` for the first five cases; (e) and (f) were added afterwards and went RED on the first implementation (`tests 27 / pass 25 / fail 2 / exit 1`; (e): `GHCR-NO-CHANGES` exit 2, (f): the text named only a missing commit). (a), (b), (b2) failed with `GHCR-NO-SOURCE` exit 2 where exit 0 was expected, (c) with `actual 'GHCR-NO-SOURCE'`, `expected 'GHCR-SETTLED-NOT-LANDED'`. Case (d) passes before and after by construction (it pins what must not change). GREEN after the change: `tests 27 / pass 27 / fail 0 / exit 0` (the existing 20 plus 7). NGSP2R is green unchanged: `native-goldfish-host-stop-pair.test.mjs` `tests 22 / pass 22 / fail 0 / exit 0`. No existing case changed.

## Not changed / not proven

- The TN1B retire itself, `lib/routine-repair.mjs`, `lib/settled-pending-plan.mjs` and `native-goldfish-host-stop-pair.test.mjs` are untouched; nothing new is imported into the kernel file.
- The explicit-flags route with NO retained aside (a dispatch that never had a pending state) still has no candidate commit and cannot say `already-recovered`; unchanged.
- The aside fixtures reproduce the retire's layout (directory name, pending file, stop-failure record) by hand; the real retire is covered by NGHS36TN2 in `native-goldfish-host-state.test.mjs`, which is among the targeted checks of this slice.
- An aside whose pending file is unreadable or has no valid binding is skipped, as for live pending states.
- Integrated review and PO acceptance are pending; the patch was not applied to the real checkout.
