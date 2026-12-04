# C75 F (R-8, R-9) — the materialization output and the Critic lineage records commit through `commit-pipeline-owned.mjs`

Binding: AC-264 is the closest existing accepted criterion; the PRD and the Spec are unchanged. The patch edits `plugins/pipeline-core/scripts/commit-pipeline-owned.mjs` and its test only.
Base: the C75 build clone chain at 982f08ce1ceb598ba9508447131e0ee3c15194f9.

## What it adds

- **R-8 (choice stated):** `commit-pipeline-owned.mjs` itself commits the materialization output; the stage-0 bound for hand commits is not touched (`lib/stage0-commit-footprint.mjs` unchanged).
  - A dirty path is the materialization's own output only when an HMAC-authenticated record of the writer `pipeline-state.mjs materialize-architecture` in the writer-commit store (the record the writer already arms, `lib/writer-commit-capability.mjs`) lists that exact path with the sha256 of the bytes now on disk.
    Another writer's record, a record whose MAC does not verify, a file edited after the writer wrote it, a symlink and an unarmed file stay as before (foreign when tracked and dirty, `untouched` when untracked).
  - Those files are committed after the Pipeline's own state files, in commits of at most 10 paths with the design-phase trailer `Dispatch: design (elephant)` (the route the writer's printed step already names; the authorship verifier checks up to 10 paths). The result lists `materialized` and `commits`.
    No new authority: the pre-commit hook still consumes the capability record for the protected fitness-model path.
- **R-9:** `specs/<feature>/evidence/critic-lineage-<sha256>.json` (the content-addressed lineage record of the Critic round, `lib/critic-review-lineage.mjs` bindingArtifact) is owned when it is a regular, unlinked, non-empty file under 4 MiB, its record carries a `pipeline.critic-review-lineage.vN` schema and its digest equals the one in its name.
  A staged, untracked or tracked-dirty file of that shape was refused (`CPO-FOREIGN-CHANGES`) or silently left behind; now it is committed with the owned files. A wrong digest, another schema, another evidence file name, a nested copy and a symlink stay foreign.
  A lineage file the manifest also lists is committed once (the carried list is de-duplicated against the owned list).

## RED then GREEN (cases added to `commit-pipeline-owned.test.mjs`, 26 -> 29 cases)

- New case ids: "C75 F R-9: a staged or untracked Critic lineage record is committed ..." ; "C75 F R-9: a file the Critic round did not write stays foreign ..." (control, green before and after); "C75 F R-8: the materialization output (more than three files) ..." ; "C75 F R-8: more than ten materialized paths ...". They need case-completion rows if the suite's list is pinned.
- RED on the unchanged code: 3 of 4 new cases failed on the missing behaviour (`refused CPO-FOREIGN-CHANGES` for the staged lineage; `nothing-to-commit` with the six materialized files listed as `untouched`; `nothing-to-commit` for the 12 armed files).
- GREEN: `commit-pipeline-owned.test.mjs` 29 of 29; `architecture-adoption.test.mjs` 60 of 60; the check test 3 of 3.

## Not changed / not proven

- Which Critic paths the agents hit in R-9 was not observable from the repository; only the lineage record is content-addressed and verifiable. The round folder files (`specs/<feature>/evidence/critic/<packet id>/...`) and verdict files carry no digest binding in their names, so they are NOT admitted; a tracked-dirty or staged one still refuses. If those were the refused paths, the producer must bind them (a digest in the name or the manifest) first.
- The materialization's own printed next step (`writerCommitRoute`, `lib/writer-commit-capability.mjs:112`, called at `lib/architecture-design.mjs:943`) still prints the hand `git add` / `git commit -F` route with the design trailer. To make the step print `node <plugin-root>/scripts/commit-pipeline-owned.mjs --root <root> --agent` instead, that text needs changing in those two files; they are outside this slice's six-file scope.
- `lib/pipeline-owned-files.mjs` `cleanTreeRemedy` / `pipelineOwnedRemedy` (the clean-tree refusal text of push-prepare and the PO approval request) still classify these files as foreign; only this command's own classification was widened (the file is outside the scope).
- The hook-side behaviour of a real over-bound commit through this script (the commit runs from Node, no Bash guard sees it) was tested with real git but not with the installed pre-commit hooks.
- No full Verify run; no Critic review.
