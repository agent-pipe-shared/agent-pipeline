chore(architecture): regenerate the overview after the lib public-contract addition

dispatch-record-liveness.mjs joined the pipeline-core-lib public
contracts, so the generated architecture/map/overview.html was stale
(module-inventory-tests, Full Verify c69). Regenerated with
generate-architecture-overview.mjs --write; no hand edit.

AI-Assisted: true
Dispatch: stage-0 (elephant)
