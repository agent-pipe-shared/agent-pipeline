---
type: Governed Module
id: repo-tools
responsibility: Repository-level operating tools for the maintainers of this repository (the top-level scripts folder), built on the plugin library.
nonResponsibilities:
  - Plugin runtime hooks and guards
  - Plugin library and plugin CLI entry points
  - Verify harness execution and suite registration
  - Schema definitions
  - Anything shipped to a consumer project
ownedPaths:
  - scripts/**
publicContracts: []
allowedDependencies:
  - pipeline-core
  - pipeline-core-lib
  - schemas
authorityEffects:
  - read-write-workspace
  - execute-node-scripts
verificationEntryPoints:
  - plugins/pipeline-core/scripts/module-inventory.test.mjs
adrReferences:
  - ADR-0107
---

# Module: repo-tools

## Declared module dependencies
- [pipeline-core](pipeline-core.md): The tools import the plugin library (`plugins/pipeline-core/lib`) and nothing else above it.
- [pipeline-core-lib](pipeline-core-lib.md): The plugin library is now its own layer module; the tools import it directly (ADR-0107).
- [schemas](schemas.md): The tools may read the canonical schemas.

## Responsibility
The top-level `scripts/` folder: the repository's own operating tools (stamp, parallel and serial test runners, inventory rebaseline, derived-file refresh, delivery remeasure, clone-slice helpers and the like). It is the topmost layer together with `harness`: it imports only the plugin library and nothing imports it. The layer order and the facade policy are recorded in ADR-0107.

## Public Contracts
None. No tool of this module is a contract of another module; a tool changes its own behaviour without a map commit.

## Verification
- `node --test plugins/pipeline-core/scripts/module-inventory.test.mjs` (module ownership of the map, the module's declared entry point, as for `schemas` and `governance`)
- Each tool is otherwise tested by the `.test.mjs` file beside it (for example `node --test scripts/run-parallel.test.mjs`).
