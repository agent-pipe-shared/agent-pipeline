---
type: Governed Module
id: pipeline-core-guard
responsibility: The guard layer of the plugin library (the lib/guard folder), the shared command, path and read classification that the hooks and scripts apply.
nonResponsibilities:
  - The rest of the plugin library
  - Hook entry points
  - Script entry points
  - Skills, agents, runbooks and the install files
ownedPaths:
  - plugins/pipeline-core/lib/guard/**
publicContracts:
  - plugins/pipeline-core/lib/guard/shell-grammar.mjs
  - plugins/pipeline-core/lib/guard/po-commands.mjs
allowedDependencies:
  - pipeline-core-lib
authorityEffects:
  - read-write-workspace
  - execute-node-scripts
verificationEntryPoints:
  - plugins/pipeline-core/lib/guard/guard-split-contract.test.mjs
adrReferences:
  - ADR-0107
  - ADR-0109
---

# Module: pipeline-core-guard

## Declared module dependencies
- [pipeline-core-lib](pipeline-core-lib.md): The guard files import the plugin library and nothing above it.

## Responsibility
The folder `plugins/pipeline-core/lib/guard`. It sits directly above the plugin library and below the hooks and the scripts. Every direct child of the folder is protected source (`PB-GUARD-HOOKS`), so Candidate-34 1,000-line splits keep the contract path as a permanent facade and place pure-move sibling parts (`*-c34-*.mjs`, `*-part-*.mjs`) directly under `plugins/pipeline-core/lib/guard`. The layer order and the facade policy are recorded in ADR-0107.

## Public Contracts
The contract files are listed in the front matter above; their descriptions are kept in the Public Contracts section of [pipeline-core](pipeline-core.md), which was not changed. `po-commands.mjs` is declared by C72 W6-CB2: the pending-signing read that the proof-wait stop hook and the guards share.

## Verification
- `node --test plugins/pipeline-core/scripts/module-inventory.test.mjs` (module ownership of the map)
- `node --test plugins/pipeline-core/scripts/architecture-boundary-check.test.mjs` (the declared layer graph on the live tree)

## Recent Contract Updates (C103-C106)

- `plugins/pipeline-core/lib/guard/shell-grammar.mjs`: adds sanctioned admission for ADR-0131 `pr-merge-executor.mjs`, `register-feature-package.mjs --commit`, `prepare-dispatch.mjs critic-round prepare --auto`, `resume-hint.mjs consume|query` flag-order parity, and proven read-only search commands.
- `plugins/pipeline-core/lib/guard/po-commands.mjs`: renders Waiter v2 PO signing and approval commands with consistent copy-safe formatting across runners.
