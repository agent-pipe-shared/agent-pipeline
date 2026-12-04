feat(audit): C75 AJ the post-push manifest revision covers the proof, the readback route carries the store, and the close names the test-first gaps

Follow-up of C75 AD (PO tile A8). audit-proof-followup and
release-preflight-cli rebuild the run audit manifest after writing their
follow-up files (idempotent; a failure is a named open item, never an exit
code change). The feature close returns the build receipt's open items as
bundleOpenItems. The guard admits `publication-readback record
--audit-store <dir>` only in the export's pinned store shape. push-init
prints --audit-store in the readback command when a store is given
(PIPELINE_AUDIT_STORE; no configured-store setting exists yet).

Cases AJ1, AJ3, the executor and push-init C75 AJ cases.

AI-Assisted: true
Dispatch: stage-0 (elephant)
