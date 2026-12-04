fix: C75 F the materialization output and the Critic lineage are committed through the pipeline-owned route

R-8 and R-9 (PO tiles 2026-12-02). Held patch c75-f by Goldfish
C75-F-MATERIALIZATION-AND-CRITIC-RECORDS-COMMIT-THROUGH-THE-PIPELINE-OWNED-ROUTE:
a file listed with its current digest by the authenticated writer-commit
record of materialize-architecture, and a digest-named Critic lineage file, are
pipeline-owned; the stage-0 bound for hand commits is unchanged.

AI-Assisted: true
Dispatch: stage-0 (elephant)
