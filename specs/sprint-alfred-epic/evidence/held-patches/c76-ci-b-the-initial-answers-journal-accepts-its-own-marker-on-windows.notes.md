# C76 CI-B (CI-G6): the initial-answers journal accepts its own marker on Windows

Criterion binding: AC-264 is the closest existing accepted criterion; the PRD and the Spec are unchanged.
Patch: `c76-ci-b-the-initial-answers-journal-accepts-its-own-marker-on-windows.patch` (clone commit on base ab6401ed8; `git apply --check` exit 0 on the chain clone).

## What
`plugins/pipeline-core/lib/onboarding-initial-answers-transaction.mjs`:
- `markerSnapshot(path, { lstat, platform, assess })` (exported, with a minimal injection seam, defaults = real fs and platform): the `(mode & 0o077) !== 0` refusal now applies only off win32. On win32 the marker must instead pass the existing `assessWindowsPrivatePath(path).status === "secure"` (same assessment `governance-event-store-support-2.mjs` uses). File type, symlink, link count (1 or 2) and size checks stay on every platform.
- `sameBytes(actual, expected, platform)` (exported): the mode equality is skipped on win32 only (win32 reports 0o666 for any writable file); bytes must still match exactly.
- New first-party import: `./windows-private-state.mjs`. `guard-maintenance-window-kernel-closure.test.mjs` stays green (1/1), so no entry in `guard-maintenance-window-kernel-paths-b.mjs` is needed.

`onboarding-initial-answers-transaction.test.mjs`: two new cases and a win32 allowance for the chmod-drift assertion.
New cases:
- "a marker whose host reports 0o666 is admitted on win32 only when its DACL is secure, and refused on linux"
- "a win32 host's 0o666 target mode does not make an exact postimage drift, a linux mode change still does"
Existing case "a broken target alias and a changed file mode ..." now skips only its chmod-drift assertion on win32 (a chmod is unobservable there).

## Why
GitHub cross-platform-smoke run 47284411264: all 11 cases of this suite failed on Windows with INITIAL-ANSWERS-JOURNAL-UNSAFE; the journal refused the marker it had just created with 0o600. Product defect for every Windows user answering the first onboarding questions.

## Evidence
RED (before the production change, behavioral): 12 pass / 2 fail (both new cases). GREEN: 14/14. `bootstrap-trust-recovery.test.mjs` 8/8. Kernel closure test 1/1.

## Not changed
POSIX behaviour (mode bits still enforced on marker and targets); the pending-marker directory creation/hardening in the callers; other files in the module family.

## Not proven
No Windows host was available: the win32 path is proven only through injected platform, lstat and assessment. Whether the marker's directory is hardened so the DACL assessment reports "secure" on a real Windows host is to be confirmed by the next cross-platform-smoke run. Case-completion rows for the two new cases are refreshed by the coordinator after integration.
