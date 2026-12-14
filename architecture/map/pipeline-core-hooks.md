---
type: Governed Module
id: pipeline-core-hooks
responsibility: The hook entry points of the plugin (the hooks folder), the runner-facing guards and bridges built on the plugin library and the guard layer.
nonResponsibilities:
  - The plugin library and its guard folder
  - Script entry points
  - Skills, agents, runbooks and the install files
ownedPaths:
  - plugins/pipeline-core/hooks/**
publicContracts:
  - plugins/pipeline-core/hooks/guard-push.mjs
  - plugins/pipeline-core/hooks/antigravity-start-hint.mjs
  - plugins/pipeline-core/hooks/antigravity-pretool-guard.mjs
  - plugins/pipeline-core/hooks/guard-lifecycle-ready.mjs
  - plugins/pipeline-core/hooks/native-goldfish-host.mjs
  - plugins/pipeline-core/hooks/pretool-guard-table.mjs
allowedDependencies:
  - pipeline-core-lib
  - pipeline-core-guard
authorityEffects:
  - read-write-workspace
  - execute-node-scripts
verificationEntryPoints:
  - plugins/pipeline-core/hooks/antigravity-start-hint.test.mjs
  - plugins/pipeline-core/hooks/antigravity-pretool-guard.test.mjs
  - plugins/pipeline-core/hooks/guard-lifecycle-ready.test.mjs
  - plugins/pipeline-core/hooks/codex-compact-session-output.test.mjs
  - plugins/pipeline-core/hooks/hook-governance-scope.test.mjs
  - plugins/pipeline-core/hooks/lifecycle-denial-loop-guard.test.mjs
  - plugins/pipeline-core/hooks/pretool-dispatch.parity.test.mjs
  - plugins/pipeline-core/hooks/guard-evaluate-equality-s2b.test.mjs
  - plugins/pipeline-core/hooks/guard-evaluate-equality-s4.test.mjs
  - plugins/pipeline-core/hooks/guard-evaluate-equality-s5.test.mjs
adrReferences:
  - ADR-0107
  - ADR-0113
  - ADR-0127
---

# Module: pipeline-core-hooks

## Declared module dependencies
- [pipeline-core-lib](pipeline-core-lib.md): The hooks import the plugin library.
- [pipeline-core-guard](pipeline-core-guard.md): The hooks apply the guard classification.

## Responsibility
The folder `plugins/pipeline-core/hooks`. Hooks and scripts are peers: neither imports the other, and a piece both need lives in the plugin library. Hook entry points split below the 1,000-line bound in Candidate 34 retain their registered hook path as a permanent facade and keep sibling implementation parts (`*-c34-*.mjs`, `*-core.mjs`, `*-support.mjs`) directly under `plugins/pipeline-core/hooks`. The layer order and the facade policy are recorded in ADR-0107.

## Public Contracts
The contract files are listed in the front matter above; their descriptions are kept in the Public Contracts section of [pipeline-core](pipeline-core.md), which was not changed.

## Verification
- `node --test plugins/pipeline-core/scripts/module-inventory.test.mjs` (module ownership of the map)
- `node --test plugins/pipeline-core/scripts/architecture-boundary-check.test.mjs` (the declared layer graph on the live tree)

## Recent Contract Updates (C103-C106)

- `plugins/pipeline-core/hooks/guard-push.mjs`: adds proven read-only `gh` search bypass and ADR-0131 PR-merge executor routing.
- `plugins/pipeline-core/hooks/guard-lifecycle-ready.mjs` & `plugins/pipeline-core/hooks/pretool-guard-table.mjs`: align C105–C106 guard rules including `codex-pretool-guard.mjs` immutable plugin `scripts/`/`lib/` reference reads, `guard-git.mjs` open Critic packet checks, and `proof-wait-stop-check.mjs` Waiter v2 + Codex `0.177.4` `code_mode` handling.
- `plugins/pipeline-core/hooks/antigravity-start-hint.mjs`, `plugins/pipeline-core/hooks/antigravity-pretool-guard.mjs` & `plugins/pipeline-core/hooks/native-goldfish-host.mjs`: synchronize C106 start/pretool guardrails, native host-commit handling, and cross-runner parity.
