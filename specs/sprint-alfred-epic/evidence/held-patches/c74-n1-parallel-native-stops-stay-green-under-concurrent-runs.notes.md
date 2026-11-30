# c74-n1 — a native stop's scan reads again while a sibling stop publishes (domain-private-ownership)

Applies on top of the stamped C73 state (3bbc403cb). Criterion binding: AC-264 is the closest existing accepted criterion; the PRD and the Spec are unchanged.

## What it changes

- `native-managed-authority-support.mjs`: `readNativeManagedInventory` for the `native-goldfish` domain now reads again, bounded (6 attempts, about 0.2 s in all), when the read was refused ENOENT, `native-managed-unknown-native-entry` or `domain-private-ownership`. The retry has one home, the shared reader, so every reader of the native namespace (stop scan, finalizer, admission, repair inspection) has it.
- `native-goldfish-host-state-part-1.mjs`: `nativeAuthorityScan` drops its own copy of the ENOENT/unknown-entry retry loop (C73 G12a) and relies on the shared one. Behaviour for those two causes is unchanged.
- `native-goldfish-host-parallel-stops.test.mjs`: new case NGPS5; `harness/config/verify-case-completion-augmentations.v1.json`: NGPS5 added to that suite's row.

## Why (cause)

`writeExclusive` (native-goldfish-host-state-part-1.mjs) publishes a record by temp file, `linkSync` to the final name, then `unlinkSync` of the temp. Between link and unlink the final record has two links. The post-commit observation is written outside the registry boundary (native-goldfish-host-finalizer.mjs:851 -> native-goldfish-host-observation.mjs:199 -> writeExclusive), so a sibling stop's commit scan can meet it. A scan of a parallel stop, reading the same directory in that instant, reaches `owned()` (session-authority-domain-owner.mjs, `nlink !== 1`) and is refused `SDC-AUTHORITY-UNAVAILABLE` / `domain-private-ownership`; the stop reports `NGHF-COMMIT-EXCEPTION` or a lost terminal release. Same family as the temp-file refusals C73 G12a already retried; `domain-private-ownership` was missing from that retry. Verdict: a product race any host with several parallel stops can hit; it is not an isolation defect of the fixture (each test root is its own mkdtemp directory).

`owned()` is unchanged: the check stays exactly as strict, a persistent fault is refused after the bounded re-read.

## FE1 (C73, `budgetMs: 60000` for a stop that does not lose its release)

Kept. The refusal here is not a lock wait, FE1 neither causes nor cures it; the measurement that pointed at FE1 (2 of 6 red with, 0 of 6 without) is a small sample and the instant exists independently of FE1.

## Test

NGPS5 needs no concurrent suite copies. A worker thread runs the real reader; the main thread holds each transient open deterministically (a second hard link to a record placed outside the scanned directory; a visible temp file) and releases it 60 ms after the scan started: the scan must read again and come out `ok`. With `domain-private-ownership` removed from the re-read list the first scenario is refused `domain-private-ownership` (red).

## Open decision

This is a bounded re-read at the reader, not a fix at the publish primitive. The cause-level change is `writeExclusive` (native-goldfish-host-state-part-1.mjs lines 165-179: link then unlink), which needs a design decision (first-writer-wins without a second-link instant, or serialising the post-commit writes through the registry boundary). Other `owned()` triggers (mode bits) were checked at the finalizer's own writes: all 0600/0700.

## Not changed / not proven

- The publication primitive itself is unchanged: first-writer-wins by `link` cannot avoid the second-link instant without giving up exclusivity or adding a lock; not attempted.
- `domain-membership-race` stays absorbed by the callers (`NATIVE_TERMINAL_SIBLING_RACES`), as before.
- The journey race was not reproduced in this clone (rounds of three concurrent runs were green); the cause is shown by the deterministic case and by an earlier stress with a writer in a tight loop (domain-private-ownership 4 and 2 times in about 11 000 and 2 900 scans). Five green concurrent rounds prove little against the original rate (2 of 6).
- The full Verify run was not made.
