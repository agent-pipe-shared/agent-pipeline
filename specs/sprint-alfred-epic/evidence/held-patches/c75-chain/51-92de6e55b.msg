feat(architecture): C75 AC a mover for materialized ADR drafts and the map names the AI observation boundary

Claude Windows greenfield 070_15 report V10/V11. lib/architecture-
prospective-materialization.mjs gains materializedDraftPath and
moveMaterializedDrafts (byte-identical move to docs/adr/materialized/,
refuses a malformed id or a differing copy, never deletes without an
identical copy) and a read fallback for a moved draft; the call inside
materialize-architecture follows in a later package (signed companion
reader outside this scope). The generated architecture map index gains an
'AI observation boundary' section linking the capture-observation skill.

Cases APM022-024 and 'C75 AC V11'.

AI-Assisted: true
Dispatch: stage-0 (elephant)
