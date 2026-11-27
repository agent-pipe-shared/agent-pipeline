# ADR draft: the plugin library is cut into domain modules only after its import cycles are broken, which needs file moves

- **Status:** draft (numbered at acceptance, ADR-0069 D2)
- **Date:** 2026-11-27
- **Decision owner:** the PO (tile 2026-11-27, register entry in `docs/state.md`: the split is deferred to the next version)
- **Evidence:** `specs/sprint-alfred-epic/evidence/held-patches/c68-d14-module-split-and-production-ratchet.notes.md`, section "Item 4, the split: STOPPED, the cycle"
- **Relates to:** ADR-0107 (Decision 3, no file moves; consequence: domain modules inside `lib/` are not decided there), ADR-0109

## Context

The module `pipeline-core-lib` holds 58.5 per cent of the hand-written source. Candidate 68 gave the map a last-segment wildcard (`plugins/pipeline-core/lib/critic-*`), so a module can now be declared by file-name prefix without moving a file. Bundle D14 then tried to cut the ten domains critic, design, codex, governance, model, agy, architecture, dispatch, session and security out of the library, and measured on production imports only:

- **Every prefix imports the residue, and the residue imports every prefix.** Ten modules plus the residue form one strongly connected component. For example, the residue imports governance files 54 times and session files 42 times; session imports the residue 82 times and critic 80 times.
- **The prefixes reach each other.** About 40 prefixes of six or more files have the same importer closure: 126 prefixes and 1,110 files. Only `control`, `stack`, `test`, `external`, `threat`, `workflow`, `execution` and `parallel` lie outside it, and none of them is a domain.
- **The file level has no clean seam either.** The 774 production files directly in `lib/` form strongly connected components of 2, 7, 18, 123 and 2 files. The 123-file component spans onboarding, session, project, codex, native, agy, architecture, design and others.
- **A carve-out without moves is mostly hollow.** Keeping the residue import-closed through exact-path exceptions would leave 168 of the 237 production files of the ten prefixes in the residue, and the residue's concept page would list over a hundred exact paths.

A cut by name therefore cannot be acyclic while every file keeps its path, and ADR-0107 Decision 3 forbids moving files.

## Decision (proposed for the next version)

1. **Break the cycles before cutting.** Each cycle between a domain and the residue is broken by moving the shared piece DOWN into a small, domain-free file. That is the rule ADR-0107 Decision 1 already sets for upward imports. The order follows the 123-file component first, measured again at the start of the work.
2. **Lift ADR-0107 Decision 3 for exactly this purpose.** A file moves only to break a measured cycle. Its old path stays as a permanent facade that re-exports every name (ADR-0107 Decision 2), so every path bound by a public contract, the Verify registry, the protected-source tables or an installed copy stays valid. Test files never move.
3. **Cut a domain module only once it is acyclic.** A domain module is declared with the last-segment wildcard as soon as its production imports with the residue no longer form a cycle. Allowed dependencies follow a declared layer order, and no cycle is ever declared.
4. **Record the ratchet once per new module id.** After a cut, the contract-bypass baseline is recorded once for the new module ids through `--record-contract-bypass-baseline`, as the PO decided on 2026-11-27. It is never raised by hand.

## Meanwhile (candidate 68)

- The production-only contract-bypass ratchet keeps the coupling from growing. Test-file imports stay report-only (ADR-0109). Candidate 68 recorded these counts: harness 73, pipeline-core 7, pipeline-core-guard 90, pipeline-core-hooks 268, pipeline-core-scripts 1447, repo-tools 18.
- Two readers of `ownedPaths` do not yet understand the new wildcard: `lib/critic-split.mjs` (`matchLength`) and the size-budget reader in `lib/architecture-fitness-core.mjs`. Both must accept it before the first wildcard module is declared.

## Alternatives considered

- **Carve-out with exact-path exceptions now.** Rejected for this release by the PO: the modules would be mostly hollow, and the map would become harder to read without gaining structure.
- **Cut by layer instead of by domain** (pure helpers, core logic, host bindings). Not measured. It remains an option if the cycle-breaking moves turn out too costly.
- **Declare the cycles as allowed dependencies.** Rejected for the same reason as ADR-0107 option O3: it declares a cycle and defeats the cut.
