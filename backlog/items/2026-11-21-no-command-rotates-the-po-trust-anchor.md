---
schema: pipeline.backlog-item.v1
id: pipeline.no-command-rotates-the-po-trust-anchor
type: workflow-improvement
owner: pipeline
status: closed
created: 2026-11-21
source: "Candidate 33 heal audit and PO tile of 2026-11-21: ACCEPTANCE-PROOF-KEY-UNTRUSTED names the existing key-directory route and a manual rotation; a rotation command goes to 0.7.1"
sprint: alfred
done_when: manual
closed_at: 2026-11-23
closure_repository: self
closure_commit: 71e515adaab9ddc410cfe538c84356cbd460902a
closure_evidence: plugins/pipeline-core/scripts/po-human-approval.test.mjs
---

# No command rotates the PO trust anchor once one is registered

## Description

`project/critical-human-proof.json` holds the PO's trust anchor. `po-human-approval.mjs setup` and `bootstrap-trust-recovery.mjs` register a first anchor only: with an anchor already present that differs from the key directory's key, the bootstrap returns `TRUST-ANCHOR-REPOSITORY-CONFLICT`. No command adds or replaces a key in an anchor set that is already filled.

A PO who signs with another key meets `ACCEPTANCE-PROOF-KEY-UNTRUSTED`. In candidate 33 that refusal names two routes. The normal case, a wrong key directory, is healed with `set-po-key-directory`. A lost key or an intended key change needs a human edit of the anchor file, committed by hand. The second route has no command, no proof that the old key or the PO approved the change, and no test.

## Scope

- One attended command that rotates the trust anchor. The change is approved by a signature of the current anchor key, or by an attended recovery route when that key is lost.
- The anchor change is committed with an audit record, and every reader of the anchor sees the new key at once.
- The refusals that point at the anchor (`ACCEPTANCE-PROOF-KEY-UNTRUSTED`, the push and design-approval key checks) name the command.
- A design note or ADR before building; it is a security boundary.

## Done when

A PO can replace a lost or retired key through the command, the old key's proofs stop being accepted, the refusals name the command, and the PO accepts the behaviour.
