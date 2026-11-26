# c66-tk — a transient Pipeline consent lock is no foreign changed path in a host commit (C66 TK, toil T33)

Applies after c66-int (it edits the same files). It is a delta `0365fcbc6..HEAD` of the slice clone, so it does NOT apply to the repository until c66-int is applied first; `apply --check` on the clone that carries c66-int is exit 0
(on the repository itself it is exit 1, as expected). Criterion binding: AC-175 is the closest existing accepted criterion; the PRD and the Spec are unchanged.

## What and why

Cause confirmed by reading, not by reproducing the race. `lib/onboarding-consent-marker.mjs` creates `.agent-pipeline/onboarding-consent.json.lock` (schema `pipeline.enrollment-retirement-consent-lock.v1`, exactly the keys
`dev|ino|pid|root|schema`) only inside `withEnrollmentConsentLock`, which wraps three writers: `recordConsentGiven`, `clearConsentMarker` and `retireEnrollmentConsent`. Their callers are `scripts/onboarding-consent.mjs`,
`project-onboarding-v3.mjs` and `scripts/pipeline-state-c34-13.mjs` (enrollment retirement). The caller that matters is `inspectProjectOnboardingV3` (line 358-364): with `intent: "session"` and a `ready` result it calls
`clearConsentMarker(... "onboarding-complete")` on EVERY such inspection, marker or not. Before this patch that took the lock (and created `.agent-pipeline/`) even when the marker was absent, i.e. a pure observation wrote and removed a file.
`scripts/project-onboarding-v3.mjs inspect --intent session` is the command that reaches it; I traced the source only and did NOT trace whether a Goldfish's bootstrap/preflight runs that exact command, so "a session-start inspect in a parallel
session" is the most likely holder, not a proven one. Whoever it was, at one dispatch's stop `git ls-files --others --exclude-standard` listed the lock: neither tracked nor ignored, so it counted as a foreign path
(`NATIVE-HOST-COMMIT-PATH-MISMATCH`, extraPaths).
The cleanliness check lives in one place: `assessHostCommit` of `lib/agy-host-commit-admission.mjs` (checked with `rg -- "--others"` over `lib` and `hooks`; the other listers there are worktree cleanup, signed-quality-package, local-worker-supervisor and
rigor-floor, none of them a host-commit admission). The native finalizer stop, the hand-back pre-check (`checkSubagentHandbackBeforeStop`) and the Antigravity admission all call it, so one fix covers all of them.
`native-goldfish-host-finalizer.mjs` and `hooks/native-goldfish-host.mjs` needed no change (the hook only prints the detail).

- `lib/onboarding-consent-marker.mjs`: exports `CONSENT_LOCK_SCHEMA` and `CONSENT_LOCK_GIT_PATH` (the writer uses the schema constant; no behaviour change there). `clearConsentMarker` on an ABSENT marker now returns `{status:"absent"}` before
  taking the lock: it writes nothing, so it no longer creates `.agent-pipeline/` and the lock. An invalid reason still throws the same error (and also takes no lock). The other two writers always write, so they keep the lock.
- `lib/agy-host-commit-admission.mjs`: a closed list of ONE exact path, `.agent-pipeline/onboarding-consent.json.lock`, excluded only when it is untracked, not claimed by the child, and either gone or the writer's own regular file
  (not a symlink, 1..4096 bytes, JSON object, `schema` equal and exactly the five keys). It is excluded from the new-untracked set at the stop, from the preserved baseline set (a lock held at launch and gone at the stop would otherwise read as
  `AGY-HOST-COMMIT-BASELINE-CHANGED`; a baseline written before this change that lists it is handled too), and it is not recorded in a new baseline. No glob: a lookalike, `.lock.recover`, a product `src/x.lock`, the same name in a
  subdirectory, an empty/other-schema/extra-key/array/not-JSON lock, a symlink, a tracked lock that changed and a claimed lock all stay ordinary paths.
- Tests: AHC21-AHC23 (20 to 23 cases) in the admission suite, using the writer's own bytes (captured from `recordConsentGiven` through its `atomicWriteFileSyncFn` hook); OCM10-OCM11 in the consent suite.

## Test-first, as it happened

Cases were written before the production edit. RED on the original code: admission AHC21 (PATH-MISMATCH instead of ADMITTED) failed; AHC23 failed too but on a fixture defect (AGY-HOST-BASELINE-DIRTY), so it is NOT a valid RED for its
claimed-lock half; 21 of 23 passed (AHC22, the negative guards, passes before and after by design). The consent suite (OCM10-OCM11) was NOT run before the production edit: no RED for it exists (it would have failed on the missing exports first). Its first run came after the edit and failed OCM10 because an invalid reason still went through the lock
(a production defect, fixed in `clearConsentMarker`). Changed after the first run, as test defects only: AHC21 and AHC23 captured a baseline with `src/one.mjs` already modified (AGY-HOST-BASELINE-DIRTY). AHC22's symlink case was rewritten
BEFORE its first run (its target inside the repository would have failed for the wrong reason).

## Not changed / not proven

- A 0-byte lock (the instant between `openSync(wx)` and the descriptor write) is NOT excluded: strictness over the briefing wording ("parses as that lock schema"). A host commit that hits that microsecond window still refuses; the next attempt passes.
- The window between the validity check and the stage is not closed (the host stages only the claimed paths, so the lock is never committed either way).
- The finalizer test file and `hooks/native-goldfish-host.mjs` are unchanged; no end-to-end case drives the stop or the hand-back with a lock present (both call the shared assessment, covered by AHC21-23).
- Clearing an absent marker no longer runs the lock path's validations: a root that does not exist used to throw `ER-CONSENT-ROOT`, a symlinked `.agent-pipeline` used to throw `ER-CONSENT-ALIAS`, and the directory was created; it now returns absent
  (`readConsentMarker` already resolves an unreadable path to absent). The other two writers still validate. No test outside the six files references `ER-CONSENT-*` or the lock path (searched `plugins` and `harness`).
- Same-class transients left foreign on purpose: the marker's own write temp `onboarding-consent.json.tmp-<pid>-...` (atomic write, lives for milliseconds) and the lock's recovery guard `onboarding-consent.json.lock.recover`. The briefing named the lock only.
- The case-completion policy `harness/config/verify-case-completion-augmentations.v1.json` lists the admission cases only up to AHC17 (AHC18-AHC20 of WP-5 are not in it either); AHC21-AHC23 need the same rebaseline by the coordinator. It is outside this write scope.
- Not traced: whether the bootstrap of a Goldfish runs the `--intent session` inspection (see cause above).
- `retireEnrollmentConsent` and `recordConsentGiven` still take the lock (they write). No full Verify. Suites ran one at a time in the clone at its final commit: admission 23/23, consent marker 1/1 file (11 PASS cases inside, exit 0), finalizer 63/63 (all exit 0; the finalizer run exceeded 120 s and ran in the background). The new AHC cases are inside the registered admission suite, count assertion raised 20 to 23.
