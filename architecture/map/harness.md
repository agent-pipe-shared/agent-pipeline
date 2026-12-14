---
type: Governed Module
id: harness
responsibility: Verification runner, test orchestration, suite registration validation, and CI checks.
nonResponsibilities:
  - Plugin runtime hooks
  - Schema definitions
  - Product capability business logic
ownedPaths:
  - harness/**
publicContracts:
  - harness/scripts/verify.mjs
  - harness/scripts/check-verify-suite-registration.mjs
  - harness/scripts/check-verify-suite-append.mjs
  - harness/scripts/verify-case-completion-augmentation.mjs
  - harness/config/verify-case-completion-augmentations.v1.json
  - harness/verify-suites.json
allowedDependencies:
  - pipeline-core
  - pipeline-core-lib
  - pipeline-core-guard
  - pipeline-core-hooks
  - pipeline-core-scripts
  - schemas
authorityEffects:
  - execute-verify-suites
  - read-workspace-test-tree
verificationEntryPoints:
  - harness/scripts/shell-grammar-capability-placement.test.mjs
  - harness/scripts/check-verify-suite-registration.mjs
  - harness/scripts/check-verify-suite-append.mjs
  - harness/scripts/doc-reader-terminal-binding.test.mjs
  - harness/scripts/check-verify-case-completion-augmentation-policy.test.mjs
adrReferences:
  - ADR-0063
  - ADR-0107
  - ADR-0109
---

# Module: harness

## Declared module dependencies
- [pipeline-core](pipeline-core.md): The harness runs checks against the plugin's public verification contracts.
- [pipeline-core-lib](pipeline-core-lib.md), [pipeline-core-guard](pipeline-core-guard.md), [pipeline-core-hooks](pipeline-core-hooks.md) and [pipeline-core-scripts](pipeline-core-scripts.md): The harness imports the plugin layer modules directly (ADR-0107); the plugin is cut along its folders and the harness sits above all of them.
- [schemas](schemas.md): The harness validates evidence against canonical schemas.

## Responsibility
Verification runner, test orchestration, suite registration validation, and CI checks. Harness scripts split below the 1,000-line bound in Candidate 34 retain their entry path and place pure-move sibling helpers (`*-c34-*.mjs`, `setup-support-part-*.mjs`) under `harness/scripts`.

## Public Contracts
- `harness/scripts/verify.mjs`: Main test suite verification runner. It includes the staged private-identifier scanner's focused regression suite in the required local candidate checks. Registers the newer suites (recursive delete, Git author, dispatch-record liveness, design-package false-drift pin, the 24 declared onboarding case ids) and diagnoses the address root around the Verify run.
- `harness/scripts/check-verify-suite-registration.mjs`: Static and declarative suite registration completeness checker.
- `harness/scripts/check-verify-suite-append.mjs`: TP-13-era Git history and pending-postimage append-only check for the declarative registry. Admits several recorded case-list extensions and a first case-completion policy, evaluates the registry history against the relaxed D103 contract and needs no machine-local receipt; an in-place edit of a registered entry, even one a later commit undoes, stays refused, and the supplementary case list goes through the augmentation table instead.
- `harness/verify-suites.json`: Declarative suite registry.
- `harness/scripts/verify-case-completion-augmentation.mjs`: Canonical physical and Git-candidate loader for closed supplementary completion policies. It fills only absent policy on an exact existing suite name and file, preserving prior registration rows and rejecting conflicts or unknown targets. Reaches hard-coded suites as well, so an augmentation can extend the case list of a suite registered in the runner source.
- `harness/config/verify-case-completion-augmentations.v1.json`: Closed named-policy table consumed by the canonical loader. Declaration and disposition coverage remains checked by the real FD completion protocol.

## Verification
- `node harness/scripts/check-verify-suite-registration.mjs`
- `node harness/scripts/check-verify-suite-append.mjs`

## Alfred governance and lifecycle registration

Enrollment retirement registers three additional required suites through an
append-only registry proposal. Each policy names the complete stable case set
and binds a 131072-byte completion budget. The existing onboarding runtime suite
now declares all 24 callbacks as COR001–COR024 with a 65536-byte completion
budget. Its policy belongs to the existing builtin Verify row, and the existing
completion entry is required. Protected registration proposals remain distinct
from Source delivery and full verification.

Verify registers the Alfred governance, lifecycle, design advisory, topology and retirement suites once. Required completion policies bind individually registered case IDs; declarative additions preserve every earlier registry entry. Static fixture evidence does not qualify native runner execution.

## Scanner diagnostics verification

The additive declarative `security-scanner-diagnostics-tests` suite uses genuine
per-case completion. Its final producer-supplied stable case policy is required
and assigned once to deterministic-verification. Existing rows, policies and
coverage remain intact. Declarative consumption already occurs through the shared
closed loader; no builtin Verify mutation, exemption or new runner duty is needed.
Prepared graph receipts do not establish actual Source or whole Verify acceptance.

## RGGRAM placement fixture

The four-case `shell-grammar-capability-placement-tests` registration checks
concrete capability evidence, existing source-map ownership and actual product
surface discovery. It adds no grammar admission or kernel exemption and does
not claim to identify or repair the historical unnamed fixture.

## Item-owned delivery suite enrollment

New item-delivery suites append to the declarative registry and assign each Verify
surface once to deterministic-verification. Existing suite policies can grow only
through exact previous-policy digest-bound monotone augmentations. Earlier
registrations, qualifications and deferred legacy migration reasons remain intact.

## Recent Contract Updates (C103-C106)

- `harness/verify-suites.json`: appends C103–C106 Verify suite registrations covering `pr-merge-*`, `guard-push-gh-read-search`, `design-review-briefing`, and `pin-c106-*` regression pins.
- `harness/config/verify-case-completion-augmentations.v1.json`: records monotone, digest-bound case-completion augmentation extensions across C103–C106 without altering prior rows.
- `harness/scripts/verify.mjs` & `harness/scripts/check-verify-suite-append.mjs`: synchronize C106 verify inventory, VCR01 counts, and C105 `verify-suite-history-recovery.json` witness recording.
