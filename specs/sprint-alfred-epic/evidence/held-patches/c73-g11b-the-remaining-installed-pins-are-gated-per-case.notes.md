# C73-G11b notes: the remaining installed-copy pins are gated or re-sourced per case, broad gates narrowed

## What

Held patch `c73-g11b-the-remaining-installed-pins-are-gated-per-case.patch`, a delta on the c73-int2 head `cf48b5087`
(which already carries G11). It touches only `plugins/pipeline-core/lib/pins/` (pin files only; the gate helper is unchanged).
Criterion binding: AC-264 is the closest existing accepted criterion (fresh bounded attempt under its unchanged Spec text).
The PRD and the Spec are unchanged. Apply order: c73-int2 head `cf48b5087` first; against the repository HEAD alone the patch
does not apply (expected). Size: 680 lines, 24 pin files, no new test file, so no new Verify registration.

### 1. Whole-file gates narrowed to case level (installed-passing cases run again)

| Pin | Cases that run installed again |
|---|---|
| goldfish-bugfix-module-conflicts-with-qg-04 | RED mirror |
| shell-grammar-file-is-a-kernel-path-without-capability-placement | P1, RED P1 |
| budget-checkpoint-fires-below-the-briefed-cap | P1/P2, both RED mutants, P1 frontmatter, P1/P3, P3 hook, P2/P3 notice (7) |
| role-route-preflight-with-self-dispatch-fallback | all cases: the prompts fall back to the vendored templates under the plugin root, the .git compare keeps its own gate |
| goldfish-budgets-omit-the-closing-ceremony | both producer-side cases |
| critic-cannot-complete-a-security-review-under-the-dispatch-budget-guard | B2, C1, E1, E2, D1 |
| elephant-main-context-spent-on-wake-ups-and-inline-reads | cause-coverage case, delegationCost case |

Not narrowed (every case reads a root file or a harness import): bounded-reader-terminal-binding, handover-doc-committed-..., the
lazy-import pins (agent-obligations-says-no-and-and, capability-inventory), the already narrowed round-two pins.

### 2. Remaining pins classified (class a/b = fixed inside lib/pins/, class c = red in the source clone too)

| Pin (case) | Class | Action |
|---|---|---|
| claude-background-goldfish-is-host-committed-at-subagent-stop (i to xii, 14 cases) | a | goldfish-task template falls back to the vendored copy when the root one is absent; cases run installed |
| a-read-only-probe-can-dump-... (P6) | a | gated: templates/prompts/goldfish-task.md, critic-review.md |
| agy-driver-dispatch-and-design-routes-incomplete (F7) | a | agent-obligations falls back to the vendored copy |
| approval-bound-design-package-lives-in-an-ignored-directory (AC-113, 8 route cases) | a/b | imports the plugin pipeline-state (the harness file is a re-export shim); runs installed. Gated: point 3 (docs/adr/0063), AC-113 point 1 (.gitignore) |
| approval-verification-demands-head-equals-candidate (AC-114-h, 2 cases) | b | child `node --test` env drops NODE_TEST_CONTEXT (nested run was refused); passes in both shapes |
| brownfield-implementation-entry-demands-a-greenfield-design-block (3 cases) | a | gated: architecture/map/index.md, docs/adr |
| codex-design-readiness-child-rejects-valid-review (retained export denial) | a | gated: pipeline.user.yaml |
| critic-briefing-commands-are-admitted (C30) | a | sha256sum filler is VERSION in a checkout, a shipped grammar file otherwise |
| critic-scratch-notes-write-is-refused-again (4 root-template cases) | a | per-case gate on the root template path; vendored and agent cases run |
| dispatch-record-log-stays-empty-... (byte-identical templates) | a | gated: root templates/prompts/goldfish-task.md |
| domain-scanner-findings-need-reproduction-before-remedy (C) | a | gated: repository-root scanner config |
| every-dispatch-pays-a-bootstrap-receipt-detour (C4/A1, C5/A1) | a | shipped template read from the vendored copy when no root one |
| foreign-worktree-closes-the-implementation-gate (3 cases) | a | gated: .git |
| project-calibration-retains-new-project-placeholder (S4x, 10 cases) | a | gated: project/pipeline.json |
| readiness-input-omits-current-advisor-observation (AC-241 point 5) | a | gated: the historical readiness reports under specs/ |
| scratch-must-remain-writable-across-lifecycle-states (AC-247 point 5) | a | gated: project/guard-config.json |
| windows-os-temp-root-dacl-... (AC-270 P4) | a | gated: harness/verify-suites.json |

Class (c), red in the SOURCE clone too (run in this clone with the private-TMPDIR runner; nothing in lib/pins/ changes them):
- SDC-AUTHORITY-UNAVAILABLE / CTFR-HOST-UNAVAILABLE: advisor-demand-reuse (A4/A7 x2), codex-advisor-evidence-fails-after-host-update (x4),
  codex-readiness-private-receipt-omits-output-custody (x4), advisor-question-contract (AC-105 host limitation, called "AC-135" in G11's list is in this family),
  readiness-input-omits-current-advisor-observation (AC-241 points 2, 3, 6).
- domain-ancestor-unsafe: codex-readiness-process-root-registration (x3).
- greenfield-machine-output-and-skill-budget: happy-path.md 33012 B over the 32768 B bound.
- lifecycle-inspect-omits-current-plan-spec-digests (A3 x2): 'command' instead of 'collect-input'.
- nongit-retirement-reader-calls-inaccessible-controller-helper: the 25-callback governance-scope case.
Unverified in the source clone (same SDC code as the family, so presumed (c)): revised-native-design-cannot-reach-a-new-advisor-course:147.

Open, installed-only and not resolved: bootstrap-should-refresh-hooks-when-the-plugin-updated, "P7 keep ... FAILED self-application
attestation" (line 442): the installed preflight offers a refresh command where the pin expects an advisory. Not classified (a)/(b): the
cause was not read in the preflight; file `lib/pipeline-start-preflight*` is outside the write scope. Follow-up for the Coordinator.

## Override pin of CX8

None of the five candidates (guard-override-request-digest-drifts-after-arming, declared-system-skill-read-requires-human-override,
hgo-stale-capability-shadows-current-authorization, hgo-patch-preflight-before-signature, hgo-dead-owner-audit-lock-permanently-ambiguous-on-windows)
fails in the installed-shape copy (not in the before failing list). The pin that "ended exit 1 without a usable assertion" matches
approval-verification-demands-head-equals-candidate (AC-114-h): its nested `node --test` printed only a recursion warning, no summary line.
Class (b), fixed above. This is the best match, not a certainty.

## Counts (installed-shape copy of `plugins/pipeline-core` plus `.claude-plugin` under the clone's `scratch/`, `lib/pins/*.test.mjs`, concurrency 8)

| | tests | pass | fail | skipped |
|---|---|---|---|---|
| before (cf48b5087 = base with G11) | 4038 | 3591 | 80 | 367 |
| after (this patch, one fresh copy of the final state) | 4038 | 3665 | 23 | 350 |

The 23 remaining failures are the class (c) set above (21) plus the unverified revised-native-design case and the open bootstrap P7 case.
Skipped dropped by 17 and no case that passed before is skipped now (pass rose by 74). Source clone: every touched pin file, one
suite at a time, fail 0 (a-read-only-probe group 148 tests, 2 skipped; calibration/codex-child/windows/subagent-stop group 95 tests, 11 skipped;
role-route and critic budget 39 tests; the narrowed budget/grammar/bugfix/elephant group 41 tests; approval-verification, brownfield,
scratch-writable 37 tests). Per-file skip counts were not diffed against the base.

## Not changed / deviations

- No assertion weakened, no case deleted, no case skipped in the source checkout (every gate returns false there).
- Files outside lib/pins/ untouched. Source-checkout-gate.mjs and its test untouched.
- The before and after runs were started through capture-evidence (the briefed foreground form is moved to the background by the host after 180 s);
  one earlier before-run attempt hit the 600 s capture bound and was discarded; a second suite ran in the source clone while the before-run was active.
- The installed copy sits inside the clone, so `.git` discovery above it still finds the clone; `.git`-dependent cases were classified by reading.
- Not proven: no real consumer install, no Windows run; integrated review and PO acceptance pending.
