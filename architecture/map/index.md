# Architecture Navigation Map Index

Root index of the agent-first architecture navigation map bundle for `agent-pipeline` (OKF v0.1 format, WP-D2, Issue #104, AC-8, AC-23, Spec §7.2, Doctrine §3).

For a navigable human view, open the [generated architecture overview](overview.html).
It is derived from this index and the concept files; edit those sources and
regenerate the overview, never edit the HTML directly.

## Re-Entry Reading Order (Doctrine §3.2)

Stateless context-budgeted agents and fresh sessions re-enter this repository by reading artifacts in the following strict order (bounded by task scope, without loading unrelated implementation):

1. **`AGENTS.md`**: Universal entry point, conventions, and pointer into this architecture map.
2. **`architecture/map/index.md`**: This root map and inventory index.
3. **Concept files of touched modules**: The concept file(s) for exactly the modules touched by the task (`architecture/map/<module>.md`).
4. **Compiled decision summary**: `project/architecture-decisions.compiled.json` (or `docs/adr/`), filtered by applicability.
5. **Lifecycle state & bootstrap**: Sanctioned next actions via `pipeline-core:pipeline-start`.
6. **Owned implementation surface**: Only then, the specific implementation files owned by the authorized module.

## Governed Modules

The repository is partitioned into 10 governed modules:

- [pipeline-core](pipeline-core.md): Core agent pipeline engine, hooks, lifecycle management, guards, and CLI scripts (the residue of the plugin after the four layer modules below).
- [pipeline-core-lib](pipeline-core-lib.md): The plugin library, the foundation that the guard, hook and script layers import, with the configuration and schema data it reads.
- [pipeline-core-guard](pipeline-core-guard.md): The guard layer of the plugin library (the lib/guard folder).
- [pipeline-core-hooks](pipeline-core-hooks.md): The hook entry points of the plugin.
- [pipeline-core-scripts](pipeline-core-scripts.md): The command-line entry points of the plugin.
- [harness](harness.md): Verification runner, test orchestration, suite registration validation, and CI checks.
- [schemas](schemas.md): Canonical JSON schemas defining contracts, profiles, state, and receipts.
- [backlog](backlog.md): Sprint backlog items, evidence records, interruption baseline, and ledger history.
- [governance](governance.md): Canonical operating rules, agent roles, policies, and guardrails.
- [repo-tools](repo-tools.md): The repository's own operating tools (the top-level scripts folder and root setup/installer entry points), built on the plugin and harness layers.
