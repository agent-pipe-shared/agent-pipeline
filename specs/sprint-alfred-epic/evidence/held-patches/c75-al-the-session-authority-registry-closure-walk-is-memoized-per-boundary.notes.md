# c75 AL — the session-authority registry closure walk is memoized per boundary (candidate 75, Claude 070_15 V7 follow-up)

Criterion binding: AC-264 is the closest existing accepted criterion (fresh bounded attempt under its unchanged Spec text); the PRD and the Spec are unchanged.
Base: the applied C75 chain at `d37859b2cfd0dad32839318503920804eb028bdf` (clone `scratch/agent-out/c75-al`). The chain is NOT in the real HEAD; the patch applies to the chain clone `scratch/clones/c75b` (`apply --check` exit 0), and the check test applies it there, the repository root only where that clone is absent (a plain `apply --check` against the real HEAD fails on `admission-deadline.mjs` and the fanout test, which only exist as the chain's versions).
No Windows host was available: the Windows branch ran through the registry's platform seam and the backend's fake spawn (the file's existing emulator). The proof is the next Windows greenfield run; nothing below claims a Windows proof.

## What

`registryClosure` (`session-authority-registry-part-1.mjs`) walked the whole registry tree at the end of every `stateReadOnce`, and one admission reads the state several times inside one boundary. It now keeps the proven result on the boundary's own data object (`closureMemo`, next to `lazyHeal` and `nativeWitnesses`) under a key, and reuses it when the same boundary reads again with an unchanged key.

The key (a SHA-256 over the lines below, computed with `lstat` and `readdir` only, no native observation, no deadline check) binds:

- the repository identity (`repoDigest`);
- what the state rows index: for each row the digest of the participant, the producer record ref, every member ref with its release ref and every certificate ref (path, sha256, size). This is stronger than the briefed "known-path set": the walk's validation of unindexed historical releases and certificates also depends on member phase, the member preimage digest and the current certificate generation, all of which a changed ref digest carries;
- the identity of every walked directory and every entry below the registry root: type, dev, ino, mode, nlink, uid, size, mtime and ctime in nanoseconds, and the sorted names (a vanished entry is recorded as gone, as the walk tolerates it for the lock).

The full walk body is untouched (renamed `registryClosureWalk`): owner and private-path check per entry, the Windows native inspection of every file the boundary never read, bounds, the unindexed-entry validation, the unknown-entry refusal. It runs on the first read of a boundary, after any key change, and after any refused walk (a failed walk leaves no memo). A key that cannot be computed (entry or depth bound, unreadable entry, an unserializable participant) is no key: the full walk runs and raises its own refusal.

The memo is dropped by `publish`, `moveFile` and the `unlinkFile` seam (the registry writer's primitives), by any key change (direct writes such as heal markers or leftover moves change the walked tree), and with the boundary. It lives only on the boundary object: no module-level cache, no disk, nothing that crosses a boundary or a process; outside a boundary (legacy control context) nothing is memoized.

Diagnostic: `admission-deadline.mjs` gained `noteRegistryClosure("walk"|"memo-hit")` and `registryClosureCounts()`; the counters reset with the admission deadline (`setAdmissionDeadline` / `clearAdmissionDeadline`, like the check counts) and the `GUARD-DISPATCH-SLOW` reason now reads `... after 249.0s (1017 checks: registry-read N, native-observation M), registry closure: full walks W, memo hits H, past its ...`. The pinned parenthesis of the check classes (NGFO13) is unchanged.

| File | Change |
|---|---|
| `lib/session-authority-registry-part-1.mjs` | memo key, memo on the boundary, `registryClosureWalk` (old body), drop in `publish` / `moveFile` / `unlinkFile` (852 -> 893 lines) |
| `lib/admission-deadline.mjs` | walk and hit counters, shown in the slow refusal |
| `lib/session-authority-registry-fewer-checks.test.mjs` | new cases below (the diagnostic case lives here, not in the `native-goldfish-host-state*` files, which a parallel dispatch edits) |

New cases (each named for the case-completion row):

- `session-authority-registry-fewer-checks.test.mjs`: `C75-AL-1 two state reads in one boundary walk the registry once; the second read is a memo hit`; `C75-AL-2 a file added between two reads forces a second full walk and its checks run; a directory change alone forces it too` (unknown entry refused, refused walk not memoized, a 0644 file refused by the owner check, memo re-established after the registry is back); `C75-AL-2b a name added and removed between two reads changes the directory witness and forces the walk`; `C75-AL-3 a write through the registry writer drops the memo even when the walked tree did not change` (publish and moveFile outside the walked folder, so only the drop can explain the second walk); `C75-AL-4 a new boundary walks again: the memo never outlives the boundary that proved it`; `C75-AL-5 the owner and DACL observations run on the first walk and for an unknown file; a memo hit makes none` (win32 seam: directory inspects on the first walk, none on a hit, the stray file inspected natively before it is refused).
- Same file: `C75-AL-6 the slow refusal names the registry closure's full walks and memo hits, counted per admission and reset with it` (the existing NGFO13 pin of the check-class parenthesis stays green and untouched).

Test-first: the six registry cases AL-1..AL-5 (AL-2b included) were run RED against the original code before the first production edit (5 fail on the missing counter value -1, C75-AL-5 on 4 native inspects where 0 were expected; evidence file `evidence/C75-AL-...-red-evidence.txt`, whose wrapped exit code is 0 because `test-in.mjs` prints the inner `exit 1` instead of returning it); C75-AL-6 was added after the implementation and was not part of the RED run. GREEN 15/15. `unlinkFile` dropping the memo is not exercised by a case (it is reached only on a failed publication's temp cleanup). One case assertion was changed after implementation, with justification: C75-AL-2 first asserted the hit counter rose by exactly 1 after one heal; a heal reads the state more than once, so it now asserts that the counter rose (the criterion, reuse of the proven walk, is unchanged; the walk count stays asserted exactly).

Failure classes covered: a changed membership (added file, removed file, added-and-removed name), a non-private file, an unknown entry, a failed walk, a registry write through each writer primitive, boundary end, and the Windows native-observation count of a first walk against a hit.

## Not changed

- No check of the first walk, of a walk after a key change or of a refused walk was skipped, reordered or weakened; the walk body is the old one under a new name. No owner, DACL, private-path, bound or unknown-entry check changed.
- `session-authority-registry-part-2.mjs` and `session-authority-registry.mjs`: no change needed (every reader goes through `stateReadOnce`; the writers' primitives live in part 1).
- Direct `writeFileSync` / `unlinkSync` / `renameSync` calls in part 1 (heal markers, leftover moves, prune) do not drop the memo explicitly: they change the walked tree, so the key moves; the drop is the belt on the three primitives, the key is the braces.

## Not proven

- Windows: that the walk dominates the 249 s of the Claude 070_15 run, and that the fingerprint (Node `lstat`, `readdir`) is cheap there, are inferences; the next slow refusal shows `full walks` and `memo hits`. That an NTFS ACL change moves the entry's ctime (ChangeTime) so that the witness is as strong as a native DACL observation is expected from the platform, not tested here.
- Strength of the witness: a content change that keeps dev, ino, size, mtime and ctime identical inside one boundary (an in-place edit within one timestamp tick) would not be seen on a hit. The registry itself publishes by rename (new inode) and holds the registry lock for the boundary; the source-digest memo uses the same identity idea.
- Deviation from the briefing wording: the walk/hit counters reset per admission deadline (the deadline wraps the admission's boundaries), not per boundary; the memo itself is per boundary. The printed numbers are those of the last admission attempt, like the check counts.
- Contention: a sibling that loses the registry lock only reads it (`observeLock`) or retires a dead owner's lock; it creates nothing under the registry root while this boundary holds the lock, so a contended read does not miss the memo for that reason.
- One admission may open several boundaries (a prepare retry); each starts cold, so the memo cuts the repeats inside a boundary only. How many state reads one admission makes was measured here only through the cases (a heal reads more than once).
- The coordinator refreshes the case-completion rows and `reader-inputs/product-capability-inventory.json` after integration.
- Suites run in the clone, one at a time: `session-authority-registry-fewer-checks` 15/15, `-leftover` 9/9, `-fsync` 12/12, `session-authority-repair` 60/60, `session-authority-repair-aside` 4/4, `guard-dispatch` 98/98, `guard-maintenance-window-kernel-closure` 1/1, `native-goldfish-host-state` 113/113 (the earlier runs of some were before the final small edits, see the report for the final-state captures).
