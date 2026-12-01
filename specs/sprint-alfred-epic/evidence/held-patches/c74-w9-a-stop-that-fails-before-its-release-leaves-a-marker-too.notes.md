# C74 W9 — a native Goldfish stop that fails before its release stage leaves the same finisher marker, so its registry drift is healed

Criterion binding: AC-264 is the closest existing accepted criterion; the PRD and the Spec are unchanged.

Order: this patch is the delta `fda42330e..HEAD` of the `c74-w9` clone, so it applies only AFTER the c74-int held patch (head `fda42330e`, candidate 74 with W7b and W8). Applied alone to the repository it does not apply (`git apply --check` there exits 1, as expected); the check test therefore does not run `git apply`. It was checked with `apply --check` against the c74-int clone (exit 0).

No new test file: the cases extend the registered suite `plugins/pipeline-core/lib/native-goldfish-host-parallel-stops.test.mjs`.

## What it changes

- **Marker placement (`native-goldfish-host-finalizer.mjs`).** The C73 G12a release-pending marker used to be written just before the release, so a failure at the record write or the attempt association left the registry drift (private observation in the native namespace, member still armed) with no marker. It is now written right after the private observation is stored, and rewritten as the stop advances. A `phase` field says how far the stop got: `observed` (observation stored, record write not confirmed), `record-published`, `releasing` (the former marker). A stop that raises after the first write marks its marker `lost` in its own catch, so the next reader does not wait for a pid. A completed stop removes the marker as before; a marker of a live pid is never finished (unchanged `releasePendingIsFinishable`, any phase).
- **Finisher.** For an early phase the finisher re-reads the record by the digest the marker holds (the digest of the record bytes, known before the write), writes the attempt terminal association exactly as the stop would have, and then runs the same registry writes as for a lost release. With no record on disk, or an association it cannot prove, it leaves the marker for the existing repair route and says so: the returned array carries `left: [{dispatchId, reason}]` with `record-not-published` or `association-not-provable`.
- **Marker schema without a change of `native-goldfish-stop-outcome.mjs`.** The validator requires both public references, so before the real association exists its slot holds the admission reference (`attempt.target/sha256`, known when the attempt is bound); the finisher replaces it. Markers without a `phase` (written by C73 G12a) read as `releasing`.
- **Tests.** NGPS1C (journey: the record write raised after the record was published; a marker with phase `observed` and state `lost` remains; the next two stops commit; no registry problem, no armed member, no marker) and NGPS1D (the record write raised before anything was written: the finisher finishes nothing, says `record-not-published`, the marker stays; a live pid is not finishable in `observed`, `record-published` and `releasing`, a gone pid is). The stop child of the harness takes an `early` option (`before` / `after`) that raises inside the injected `writeRecord`. VCR01 pin of the suite raised 61 -> 77 (top-level assertions) with a C74 W9 comment; the two case ids are in the suite's augmentation row.

## Not changed / not proven

- **Case order matters.** The new cases carry the ids NGPS1C and NGPS1D (ids must be ascending) so they run before NGPS5. With ids NGPS7 and NGPS8 behind NGPS6, NGPS5 (scan during a held transient second link, a 60 ms sleep against a read-again of about 0.2 s) failed on every run in the clone while it passed 8/8 twice on the c74-int head. The suite's registered tests and its bottom loop both run the cases (the first assertion of a new case printed twice), so a heavy case overlapping NGPS5 starves its main-thread sleep. NGPS5 itself, and `test-case-completion.mjs`, were not changed: this timing sensitivity of NGPS5 is a follow-up.
- A stop that dies after the association was published but before the `releasing` rewrite finds the association file already present when the finisher tries to write it again: reported as `association-not-provable`, not healed. A hook ended by the host before the first marker write still leaves nothing.
- The record-not-written case is not healed: nothing provable exists, and the marker stays for the registry repair routes (`retire-settled-members`, the recovery plan of a landed commit).
- `native-goldfish-stop-outcome.mjs` (marker validator, outside the write scope) was not changed; the admission-reference placeholder in the association slot is the consequence.
- The `session-authority-repair` heal verb still does not call the finisher. Not run: the other native-goldfish suites (`native-goldfish-host-state`, `-stop-pair`, `-finalizer`), `repair-map`, the full Verify.

## Checks

In the clone, one suite at a time: `native-goldfish-host-parallel-stops` 10/10 (NGPS0, NGPS1, NGPS1B, NGPS1C, NGPS1D, NGPS2-NGPS6); `check-verify-case-completion` 32/32 after the pin change (VCR01 was red with 77 observed vs 61 pinned before it). RED first: with only the test changes NGPS7/NGPS8 (later renamed NGPS1C/NGPS1D) failed on the missing marker (`actual: 0, expected: 1`).
