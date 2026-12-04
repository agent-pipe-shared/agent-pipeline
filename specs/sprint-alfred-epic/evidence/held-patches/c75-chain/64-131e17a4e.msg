feat(audit): C75 AK2 the independent audit store is one machine-plane setting that every post-push step reads

PO tile 2026-12-03 (successor of C75 AK, assumption A16). The machine
plane (~/.agent-pipeline/machine.json, per machine, never committed) gains
an optional key auditStore: null or an absolute directory outside any
repository. resolveAuditStore in lib/run-audit-manifest.mjs takes the
explicit flag, then the machine-plane key, then PIPELINE_AUDIT_STORE, then
none, and names an invalid value as an open item. push-init (printed
readback command), publication-readback record, release-preflight-cli and
audit-proof-followup use it; no exit code changes. The guard admits
audit-proof-followup --audit-store in the pinned store shape. The signing
path's read-only copy of the machine-plane validator
(po-human-approval-read.mjs) accepts and refuses the same key, so a plane
with auditStore never reads invalid there.

Cases: two machine-plane cases (with read-copy parity), AK2-1..4 in
run-audit-manifest, one push-init case.

AI-Assisted: true
Dispatch: stage-0 (elephant)
