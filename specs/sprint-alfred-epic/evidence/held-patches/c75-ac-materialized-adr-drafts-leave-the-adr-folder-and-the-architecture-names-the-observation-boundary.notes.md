# c75 AC — materialized ADR drafts leave docs/adr (helper and reader fallback delivered, wiring blocked by scope) and the consumer map names the AI observation boundary

Saved against the clone base 33d66962c (C75 chain applied). The criterion binding is AC-264, the closest existing accepted criterion; the PRD and the Spec are unchanged.

## What it adds

- `lib/architecture-prospective-materialization.mjs`: `materializedDraftPath(path)` (`docs/adr/draft-x.md` to `docs/adr/materialized/draft-x.md`) and `moveMaterializedDrafts(rootDir, ids)` (ids are `NNNN-<slug>`; moves `draft-<slug>.md` and `.json` byte for byte with a rename; a draft that is not there stays untouched; an existing identical copy in `materialized/` just removes the source; a DIFFERENT copy refuses `DDB-PROSPECTIVE-MOVE-TARGET-DRIFT`; a malformed id refuses `DDB-PROSPECTIVE-MOVE-ID`; no draft byte is ever deleted without an identical copy). `inspectProspectiveArchitectureManifest` now resolves a draft input that is no longer at `docs/adr/draft-*` from the moved location; the signed sha256 still binds the exact bytes (`INPUT-DRIFT` otherwise).
- `lib/architecture-design.mjs` (consumer map text only): the generated `architecture/map/index.md` ends with a short section `## AI observation boundary`: what the Pipeline's observation governance governs (what an agent may record publicly about the project, how it is sanitized) and a link to the shipped document `skills/capture-observation/SKILL.md` (relative to the plugin root; a consumer tree does not hold the plugin). A reference only: no rule, check or gate.
- `lib/architecture-effective-decisions.mjs`: one comment of `inspectAdrDraftBindings` updated (a materialized draft moves out and is no longer listed).

## Reader survey (V10)

Read for a draft by its `docs/adr/draft-*` path: `inspectAdrDraftBindings` (effective-decisions; used by `finish-feature-support` `detectOpenAdrDrafts` and `chosenUnmaterializedAdrDrafts`, and by `close-quality-readback` through its injected `adrDraftStates` reader) lists only drafts still in `docs/adr`, so a moved draft simply leaves the list; the accepted NNNN record is what those readers already look at. No change needed there. `create-adr.mjs --refresh` and `--discard` list `docs/adr/draft-*.md` non-recursively, so `materialized/` is ignored (case APM024). `bind-adr-proposals.mjs` runs before materialization. The digest-binding readers are the problem below.

## BLOCKED PART (outside the write scope): the call of the mover

`materialize-architecture` does NOT yet move the drafts. Wiring it (a `moveMaterializedDrafts(root, ids)` call after the retained reference in `materializeArchitectureDesign`, `lib/architecture-design.mjs` ~line 978, ids from `readApprovedDesignDecisionBindingsHandle(handle).prospective.decisions[].entry.id`) was built and run: 10 existing cases went red with `DDB-SOURCE-UNAVAILABLE` because `lib/design-decision-bindings.mjs` `readSources` (lines ~246-256) reads every signed companion, drafts included, from the physical `docs/adr/draft-*` path. Needed change (file outside this write scope): in `readSources`, when a companion path starts with `docs/adr/draft-` and is absent, read `materializedDraftPath(path)` instead (digest check unchanged; `candidateProvenance`, line ~311, reads the candidate commit blob at the original path and needs no change). Further out-of-scope items for the wiring: the existing case APM001 reads the draft after `materialize-architecture` and must read the moved path; APM021 asserts `sidecars>=3` including the kept draft (unchanged here, would become 2); the "same pipeline-owned commit" needs the writer-commit arming of `pipeline-state` / `commit-pipeline-owned.mjs` (`lib/pipeline-owned-files.mjs` classification) to include the moved paths (deleted `docs/adr/draft-*`, new `docs/adr/materialized/*`); not examined. The sources of a signed approval are also read by `lib/design-approval-binding.mjs` paths not examined.

## Cases (new, all in existing suites)

`architecture-prospective-materialization.test.mjs`: `APM022` (mover moves the pair byte for byte, second run moves nothing, manifest inspection resolves the moved bytes with the pre-move signed digests), `APM023` (a never-materialized draft stays; a changed copy in `materialized/` refuses; malformed id refuses), `APM024` (create-adr --refresh ignores `materialized/`). `architecture-design.test.mjs`: `C75 AC V11` (index carries the `AI observation boundary` section, mentions public recording and sanitizing, the linked document exists in the plugin, the module list keeps its place). The two suites grew by 3 and 1 cases: their case-completion rows need a refresh (the design suite names tests by title).
APM022-024 were first written as end-to-end cases (materialize-architecture moves the pair; never-materialized stays; refresh ignores) and ran RED (`evidence/C75-AC-...-red-evidence.txt`: 21 pass, 3 fail on missing behaviour). After the wiring turned ten existing cases red for the out-of-scope reason above, they were rewritten against the mover itself: the end-to-end assertion is NOT delivered. Justification: the criterion's end-to-end outcome is blocked by scope, not weakened by choice.

## Not changed

`architecture-map-scaffold.mjs` (`initialGreenfieldMapTargets`, another consumer map writer) carries no observation section. `bind-adr-proposals.mjs`, `close-quality-readback.mjs`, `create-adr.mjs`, `finish-feature-support.mjs` untouched.

## Not proven

The move inside `materialize-architecture`, its commit, and every re-verification after it. Nothing was run on Windows. The architecture-design suite and the C75 AC V11 case were run with the evidence files named in the report.
