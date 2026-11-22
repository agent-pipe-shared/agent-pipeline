---
type: Governed Module
id: repo-tools
responsibility: Repository-level operating tools and root setup/installer entry points for maintainers of this repository (the top-level scripts folder plus install-agy.mjs, setup.mjs and setup.test.mjs).
nonResponsibilities:
  - Plugin runtime hooks and guards
  - Plugin library and plugin CLI entry points
  - Verify harness execution and suite registration
  - Schema definitions
  - Anything shipped inside an installed consumer plugin bundle
ownedPaths:
  - scripts/**
  - install-agy.mjs
  - setup.mjs
  - setup.test.mjs
publicContracts: []
allowedDependencies:
  - pipeline-core
  - pipeline-core-lib
  - pipeline-core-scripts
  - harness
  - schemas
authorityEffects:
  - read-write-workspace
  - execute-node-scripts
verificationEntryPoints:
  - plugins/pipeline-core/scripts/module-inventory.test.mjs
adrReferences:
  - ADR-0107
  - ADR-0109
---

# Module: repo-tools

## Declared module dependencies
- [pipeline-core](pipeline-core.md): The root `install-agy.mjs` entry point delegates to `plugins/pipeline-core/install-agy.mjs`.
- [pipeline-core-lib](pipeline-core-lib.md): Operating tools and root `setup.mjs` import the plugin library directly (ADR-0107).
- [pipeline-core-scripts](pipeline-core-scripts.md): Root `setup.mjs` calls V3 bootstrap and toolchain preflight entry points.
- [harness](harness.md): Root `setup.mjs` imports its Candidate-34 split support modules (`harness/scripts/setup-support-part-1.mjs` and `setup-support-part-2.mjs`). Nothing in `harness` or the plugin layers imports `repo-tools`.
- [schemas](schemas.md): Operating tools and root `setup.mjs` read and validate canonical schemas.

## Responsibility
The top-level `scripts/` folder together with the repository-root setup and installer entry points (`install-agy.mjs`, `setup.mjs`, `setup.test.mjs`, assigned in Candidate 35 under PO decision `D35-2`). It sits at the top of the repository dependency DAG: it may import `harness`, the plugin layers, and `schemas`, and no governed module imports it. The layer order, permanent facade policy, and test-import rule are recorded in ADR-0107 and ADR-0109.

## Public Contracts
None. No file of this module is imported by a non-test source file of another module; tools evolve without requiring cross-module contract consumers to migrate.

## Verification
- `node --test plugins/pipeline-core/scripts/module-inventory.test.mjs` (module ownership of the map)
- `node setup.test.mjs` (root setup compiler and projection invariants)
- Each tool in `scripts/` is tested by the `.test.mjs` file beside it (for example `node --test scripts/arch-release-numbers.test.mjs`).
