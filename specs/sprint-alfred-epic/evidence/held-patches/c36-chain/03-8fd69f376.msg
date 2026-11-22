fix(verifiers,command-catalogue): resolve ADR-0107 split module parts across static scanners and G23 help

- Extend `defaultReadText` in `harness/scripts/check-auth-gate-inventory-drift.mjs` to include C34 split siblings of `pipeline-state.mjs` and `po-human-approval.mjs` (`CRITICAL_COMMAND_KINDS` and CLI command literals).
- Allow `evaluateDoneWhen` (`contains` on `.mjs` paths) in `check-backlog-done-predicate.mjs` to traverse up to 2 hops of safe relative `.mjs` imports when the facade file exists, resolving the 12 C34 split-moved backlog predicates without mutating closed backlog items.
- Restore the `Usage: node ...` CLI header in `plugins/pipeline-core/scripts/onboarding-init.mjs` so `discoverEntryPoints` (`PCI23`/`PCI30`) continues to classify it after its C34 split.
- Admit `runner-switch.mjs` (`--help` / `-h`) in `SCRIPTS_ANSWERING_HELP` (`command-catalogue.mjs`) and exclude non-CLI C34 split support modules in `g23-read-help.test.mjs`.

AI-Assisted: true
Dispatch: stage-0 (elephant)
