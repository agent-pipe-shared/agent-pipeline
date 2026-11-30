# C73-G11 notes: pins that need the source checkout skip with a stated reason in an installed plugin copy

## What

Held patch `c73-g11-installed-pins-skip-source-checkout-cases-with-a-stated-reason.patch`, a delta on the c73-int2 head
(`e2d2cf092`). It touches only `plugins/pipeline-core/lib/pins/`.

- New `lib/pins/source-checkout-gate.mjs`: `sourceCheckoutGate(root, relPaths)` returns `{ ok, missing, skip }`; `skip` is `false`
  when every named root path exists, otherwise a reason naming each missing path and stating
  "source-checkout-only pin; not runnable in an installed plugin copy" (usable as `{ skip: gate.skip }` in node:test).
  `gatedTestFunction(gate, test)` wraps `test`/`describe` so a file with many top-level cases is gated by one line
  (beyond the briefed helper; it keeps `test.after` and friends).
- New `lib/pins/source-checkout-gate.test.mjs` (5 cases). It is a new test file: it needs registration in the Verify suite list
  (Coordinator; `harness/verify-suites.json` is protected).
- 32 pins gated at file or case level (the table below lists the first 23; the second round is in the not-classified section; the
  patch has 34 file diffs: 32 pins plus the gate and its test, 976 lines, under the 1000-line bound, so a continuation needs a
  second patch); assertion
  bodies unchanged; every gate returns `skip: false` in the source checkout.
- State: this is a partial sweep (outcome checkpoint). The gate and 32 pins are delivered and green in the source clone; the
  not-classified list below is the remaining work.

Criterion binding: AC-264 is the closest existing accepted criterion (fresh bounded attempt under its unchanged Spec text).
The PRD and the Spec are unchanged.

## Apply order

The patch is a delta on c73-int2 head `e2d2cf092`: apply that first. Against the repository HEAD alone it does not apply (expected).

## Table: pin -> class -> action

Class (a) source-checkout assumption: the pin reads repository-root files or runs git against an enclosing checkout; action: gate.
File-level = the whole file skips in an installed copy; case-level = only the named cases skip.

| Pin (lib/pins/...) | Class | Action |
|---|---|---|
| desktop-app-support-is-unverified | a (docs/, backlog/ at top level) | file-level describe skip; text read only when present |
| goldfish-budgets-omit-the-closing-ceremony | a (templates/) | file-level |
| budget-checkpoint-fires-below-the-briefed-cap | a (templates/, roles/) | file-level |
| critic-cannot-complete-a-security-review-under-the-dispatch-budget-guard | a (templates/) | file-level |
| agent-obligations-says-no-and-and-while-the-guard-admits-six-segments | a (harness/ static import) | lazy import plus file-level |
| bounded-reader-terminal-binding | a (harness/ static imports) | lazy import plus file-level |
| capability-inventory-checker-is-red-at-head | a (harness/, docs/) | lazy import plus file-level |
| dispatch-record-ownership-binds-an-attempted-creation | a (.git, git rev-parse at load) | top-level git made lazy; file-level |
| dispatch-records-land-under-specs-evidence | a (.git, templates/) | top-level git made lazy; file-level |
| elephant-main-context-spent-on-wake-ups-and-inline-reads | a (roles/) | file-level |
| handover-doc-committed-without-governance-classification | a (governance/) | file-level |
| installed-design-trailer-example-is-rejected-by-git-guard | a (harness/ generator; specs/ note and history) | case-level: generator case and the two D129 cases |
| codex-wsl-required-advisor-has-no-completable-route | a (LICENSE, .git, git at load) | top-level git made lazy; file-level |
| project-resource-budget-headroom-is-not-reported | a (harness/scripts/verify.mjs) | case-level: A8 only |
| role-route-preflight-with-self-dispatch-fallback | a (templates/, .git) | file-level; top-level template reads and HEAD compare made lazy |
| goldfish-bugfix-module-conflicts-with-qg-04 | a (templates/, guardrails/, roles/) | file-level |
| goldfish-test-briefs-lack-targeted-and-quick-command-routes | a (templates/) | file-level |
| opus-critic-only-batched-for-architecture-and-security | a (policies/, templates/, roles/) | file-level |
| shell-grammar-file-is-a-kernel-path-without-capability-placement | a (docs/, harness/) | file-level |
| design-workflow-package-omits-contract | a (specs/) | file-level |
| acceptance-criteria-are-examined-as-whole-user-journeys | a (templates/) | file-level |
| advertised-git-to-head-pipeline-is-refused | a (.git, docs/state.md, README.md) | file-level |
| agent-obligations-synopses-match-the-scripts | a (templates/) | file-level |

Class (b), real installed-shape defect: the SECGATE-2 copy list defect named in the measurement
(`worktree-discovery-read.mjs` missing from the fixture copy list) is already fixed in the clone base
(`lib/project-onboarding-v3.test.mjs` COPY_MAP carries it, C72 W6-DC2 restatement); that file is outside `lib/pins/`, so nothing
was changed. Not re-run in the installed shape (see Not proven).

Class (c), red in the source clone itself: `capability-inventory-checker-is-red-at-head`, three cases
"AC-121 ... [needs protected patch ALF-C-AC121-REG]" (checker finding about verify-phase surfaces
`runner-transcript-recovery-export-tests` and `-hosts-tests`). Red identically in one run at the base clone (c73-int2) and one run
in the g11 clone with the patch; not touched.

## Not classified (not reached in this dispatch)

Pins whose cases failed in the installed-shape run and were matched to a file only by case-name search, not yet gated or classified:
(Second-round case-level gates, added after the full installed run: agy-imported-plugin-snapshot (P7 docs case),
pipeline-hooks-act-in-repositories (AC-226 docs case), no-uninstall-path (SETUP.md case), codex-bootstrap-in-the-typed-next-action
(2 cases), digest-pinned-powershell (2 eol=lf cases), design-trailer-verifier-lost-after-closure (AC-A4, AC-A5, AC-B3),
dispatch-budget-lock (AC3 case), three-runner-happy-path (AC-264 case), signing-default-test-fixture (P3 case). The file-level
gates of advertised-git-to-head, opus-critic, acceptance-criteria, design-workflow and agent-obligations-synopses were narrowed to
the cases that read the checkout. Verified: source clone fail 0; fresh installed copy for these 14 files: tests 429, pass 338,
fail 0, skipped 91.)

Still failing in the full installed run and not gated or classified (mapped to files by case-name search; may be incomplete):
critic-briefing-commands-are-admitted (C72 W1-D C30), codex-readiness-process-root-registration, approval-verification-demands-head-equals-candidate
(AC-114-h), claude-background-goldfish-is-host-committed-at-subagent-stop (cases i to xii), windows-os-temp-root-dacl... (AC-270 P4),
readiness-input-omits-current-advisor-observation (AC-241), brownfield-implementation-entry-demands-a-greenfield-design-block,
domain-scanner-findings-need-reproduction-before-remedy (C: scanner config), nongit-retirement-reader-calls-inaccessible-controller-helper,
scratch-must-remain-writable-across-lifecycle-states (AC-247 point 5), approval-bound-design-package-lives-in-an-ignored-directory (AC-113),
advisor-question-contract-and-final-source-binding-conflict, dispatch-record-log-stays-empty-despite-mandatory-phase-entries,
codex-design-readiness-child-rejects-valid-review, codex-advisor-evidence-fails-after-host-update, codex-readiness-private-receipt-omits-output-custody,
bootstrap-should-refresh-hooks-when-the-plugin-updated (P7 keep), foreign-worktree-closes-the-implementation-gate (AC2 cases),
a-read-only-probe-can-dump-the-process-environment-into-a-transcript, every-dispatch-pays-a-bootstrap-receipt-detour (C4/A1, C5/A1,
two-copies), agy-driver-dispatch-and-design-routes-incomplete, advisor-demand-reuse-has-no-design-course-bound,
project-calibration-retains-new-project-placeholder (S4x), the governance-scope 23-callback completion case.
Their classes (a) versus (b) are not decided; the `.git`-dependent ones (the SubagentStop and HostCommit cases, S4x identity cases)
need the class read from the code, because a copy under the clone still finds the clone's `.git`.

## Not changed

- No assertion weakened, no case deleted, no case skipped in the source checkout.
- Files outside `lib/pins/` are not touched.
- `installed-design-trailer-example-is-rejected-by-git-guard` keeps its installed-relevant cases running (only the generator case and
  the two D129 history cases are gated).

## Not proven

- The measurement shape is a copy of `plugins/pipeline-core` plus `.claude-plugin` under the clone's `scratch/`, which still finds
  the clone's `.git` walking upward. `.git`-dependent cases were classified (a) by reading the code, not by the run.
- No run on a real consumer install and no Windows run. Integrated review and PO acceptance are pending.

## Counts (installed-shape copy, `lib/pins/*.test.mjs`, concurrency 4)

- Before (base plus only the desktop pin gated): tests 3904, pass 3643, fail 183, skipped 78.
- After, full glob on a copy of the patch state before the second-round narrowing (tests 4038, pass 3380, fail 92, skipped 566).
  `pass` dropped by 263 because file-level gates then skipped cases that passed before; the second round narrowed five such pins
  (their installed result is in the not-classified section) and the rest is the next step. No full-glob run on the final patch.
- Failing set after (92 cases) is the not-classified list above; the SECGATE-2 case is not in it.
- Source clone, every gated pin: fail 0 (the 3 AC-121 cases excluded, red at the base too); desktop pin tests 15, pass 10, skipped 5
  (the 5 skips existed before).
- SECGATE-2: the before-run failure list shows no SECGATE-2 case on this base, consistent with the COPY_MAP already carrying
  `worktree-discovery-read.mjs`; the full after-run list confirms it.
- Override pin named by CX8 not identified; candidates, unclassified: guard-override-request-digest-drifts-after-arming,
  declared-system-skill-read-requires-human-override, hgo-stale-capability-shadows-current-authorization,
  hgo-patch-preflight-before-signature, hgo-dead-owner-audit-lock-permanently-ambiguous-on-windows.
- The not-classified list above was built from failing case-name fragments and may be incomplete.
