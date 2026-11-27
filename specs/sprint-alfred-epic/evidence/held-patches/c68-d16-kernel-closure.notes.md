# c68-d16 — the never-liftable kernel path list is transitively closed again over the C68 import edges (candidate 68)

Applies after c68-s7 + c68-s1 + c68-d1..d6 + c68-d8..d15 + the integration commits (delta on that state; it does not apply to the repository before them). Criterion binding: AC-239 is the closest existing accepted criterion; the PRD and the Spec are unchanged.

## What it changes

GMWKC01 (`guard-maintenance-window-kernel-closure.test.mjs`) failed on the integration base with 14 violations (RED, run in the clone before the first edit):

```
NEVER_LIFTABLE_KERNEL_PATHS is not transitively closed (14 violation(s)):
 project-onboarding-v3.mjs        imports ./onboarding-scaffold-paths.mjs
 runtime-projection-v3.mjs        imports ./codex-custom-agents.mjs
 critical-action-approval-card.mjs imports ./close-critic-disposition.mjs
 commit-msg-hook-install-core.mjs declares 6 dynamic-import edges, source has 7
 register-feature-package.mjs     imports ./commit-pipeline-owned.mjs
 security-completeness-gate.mjs   imports ./security-triage-receipt.mjs
 agy-host-commit-admission.mjs    imports ./running-goldfish-scope.mjs
 close-acceptance-record.mjs      imports ./close-critic-disposition.mjs
 critic-route-assurance.mjs       imports ./codex-critic-launch-route.mjs
 critic-acknowledgement.mjs       imports ./close-critic-disposition.mjs
 pipeline-state-c34-13.mjs        imports ./architecture-boundary-check.mjs
 commit-pipeline-owned.mjs        imports ../lib/running-goldfish-scope.mjs
 architecture-boundary-check.mjs  contains a dynamic import() the scanner cannot classify
 architecture-boundary-check.mjs  imports ../lib/architecture-contract-bypass-ratchet.mjs
14 !== 0     (exit 1)
```

- (b) `DYNAMIC_IMPORT_EDGES` (declared in the closure suite) now lists the seventh call site of `lib/commit-msg-hook-install-core.mjs`, `./stage0-commit-footprint.mjs`, in the source's own spelling and order.
- (c) The scanner was not at fault in its classification, only fooled by prose: line 725 of `scripts/architecture-boundary-check.mjs` is a template literal that contained the words `import(s)`, which has the call shape. The message now says `imports`; its meaning and every pinned refusal code are unchanged (nothing in the repository pins that wording). The scanner and its tests are untouched, no exemption was added.
- (a) Ten paths were appended to `KERNEL_PATHS_B` (`lib/guard-maintenance-window-kernel-paths-b.mjs`, the table that already holds the later candidate closures), each with the importer that pulled it in:

| Added path | Pulled in by |
|---|---|
| `lib/onboarding-scaffold-paths.mjs` | `lib/project-onboarding-v3.mjs`, `lib/stage0-commit-footprint.mjs` |
| `lib/codex-custom-agents.mjs` | `lib/runtime-projection-v3.mjs` |
| `lib/close-critic-disposition.mjs` | `lib/critical-action-approval-card.mjs`, `lib/close-acceptance-record.mjs`, `lib/critic-acknowledgement.mjs` |
| `lib/stage0-commit-footprint.mjs` | `lib/commit-msg-hook-install-core.mjs` (the newly declared dynamic edge) |
| `scripts/commit-pipeline-owned.mjs` | `scripts/register-feature-package.mjs` |
| `lib/security-triage-receipt.mjs` | `lib/security-completeness-gate.mjs` |
| `lib/running-goldfish-scope.mjs` | `lib/agy-host-commit-admission.mjs`, `scripts/commit-pipeline-owned.mjs` |
| `lib/codex-critic-launch-route.mjs` | `lib/critic-route-assurance.mjs` |
| `scripts/architecture-boundary-check.mjs` | `scripts/pipeline-state-c34-13.mjs` |
| `lib/architecture-contract-bypass-ratchet.mjs` | `scripts/architecture-boundary-check.mjs` |

  The second-hop files these import (for example `po-key-directory.mjs`, `native-goldfish-stop-outcome.mjs`, `critic-course-admission.mjs`, `entrypoint.mjs`) were already kernel, so the closure needed no further additions. The newly reached `lib/stage0-commit-footprint.mjs` has one literal lazy call site (`./guard-devplan-policy.mjs`, already kernel); it is declared in `DYNAMIC_IMPORT_EDGES` as well, because the scanner refuses an undeclared dynamic import.
- GMWKC03: `docs/guard-maintenance-window-threat-model.md` gets one bullet in its Protected-assets prose naming each new path.

## Checks (clone, one suite at a time)

- Closure suite: 11 of 11 cases pass (GMWKC01 and GMWKC03 were the red ones).
- `guard-maintenance-window.test.mjs`: pass. `pins/kernel-closure-check-masks-violations-after-the-first.test.mjs`: 8 of 8. `pins/shell-grammar-file-is-a-kernel-path-without-capability-placement.test.mjs`: 8 of 8. `architecture-boundary-check.test.mjs`: 90 of 90.
- Other readers of the kernel tables, run for completeness: `guard-gate-strength.test.mjs`, `guard-gate-strength-origin-attestation.test.mjs`, `lib/guard/guard-split-contract.test.mjs` (5 of 5), `pins/codex-bootstrap-in-the-typed-next-action.test.mjs` (8 of 8): all pass.
- The clone's own `architecture-boundary-check.mjs --root <clone>` after the last edit: pass, 0 violations; the contract-bypass ratchet is unchanged. File lengths: boundary check 953, closure suite 962, kernel-paths-b 606.

## Not changed / not proven

- No kernel path was removed, the scanner and its classification were not touched, and no exemption was added. `kernel-paths-a` and the two test files named in the scope needed no change.
- The scanner can still be fooled by the text `import(` inside a string or template literal of a kernel file; that is a scanner property and was left as is (this patch rewords the one occurrence). A future kernel-file message with that shape will fail GMWKC01 again until reworded.
- The full Verify run was not made; integrated review and PO acceptance are pending with the Coordinator. The patch was saved against the integration clone (`apply --check` exit 0 there); an `apply --check` against the real HEAD is expected to fail until the earlier held patches are applied.
