---
schema: pipeline.backlog-item.v1
id: pipeline.audit-trail-keeps-raw-dispatch-evidence-and-orchestrator-attested-integrations
type: workflow-improvement
owner: pipeline
status: closed
created: 2026-11-21
source: "PO 2026-11-21, from §6.2 (audit trail and auditor evidence package) of the Antigravity greenfield report: record this gap and close it in candidate 34"
sprint: alfred
done_when: manual
closed_at: 2026-11-23
closure_repository: self
closure_commit: 48ca10b0a660d9263321de47d110d62b40ef2fc3
closure_evidence: plugins/pipeline-core/scripts/audit-bundle.mjs
---

# Two gaps in the auditor evidence package

## Description

An auditor package was cheap in the greenfield run: `finish-feature.mjs` and `audit-proof-followup.mjs` built a self-contained audit bundle (19 artefacts, both Critic reports, the redacted dispatch projection, the SBOM record, the gate changes and all four signed proofs, `audit-bundle.mjs verify` exit 0). Two things an auditor cannot get from the pushed repository:

1. **The raw dispatch evidence is never pushed.** Onboarding seeds `/evidence/` into a new project's `.gitignore` on purpose: `security-scan` refuses a dirty tree, so tracked Verify and security outputs there would make the security gate unsatisfiable. The same directory also receives `evidence/dispatch-record-*.json` and `evidence/*-red-evidence.txt`, which are durable records, not outputs that change on every run. Only their redacted form with SHA-256 digests reaches the bundle (`specs/<feature>/evidence/dispatch-projection.json`). An auditor can check the digests against nothing. Related closed items: `2026-08-16-gitignore-evidence-rule-swallows-durable-spec-artifacts`, `2026-08-17-evidence-gitignore-left-dozens-of-durable-artifacts-untracked`. Raw red evidence can carry an absolute host path (`2026-09-02-red-evidence-captured-from-node-test-embeds-the-absolute-repository-path`), so pushing it unredacted is not the fix by itself.
2. **Parallel integrations on Antigravity are only orchestrator-attested.** When several worktree branches of one wave land, only the first lands by fast-forward with its own authorship; every other one lands as `Commit-Act: orchestrator`, `orchestrator-attested`, `hostObserved: false`. The Pipeline discloses this rather than claiming a host observation, but an auditor sees most of a parallel wave as the orchestrator's own act.

## Direction (to be decided, see the PO tiles of 2026-11-21)

- For 1: keep the raw records out of the push but put them, with their digests, into the local audit bundle so `audit-bundle.mjs verify` can check the projection against them; or move the durable records to a tracked path after a redaction check; or keep the projection as the only record and say so in the bundle's index.
- For 2: let `agy-native-integrate.mjs` land every branch of a wave with its original commit metadata when it is rebased or cherry-picked onto the same parent tree, and record which ones the host observed; a branch that cannot keep its metadata stays `orchestrator-attested`.

## PO decision (tile of 2026-11-21)

For 1: the local audit bundle carries the raw records, and `audit-bundle.mjs verify` checks the redacted projection against them. Only the redacted projection is pushed, so no host path reaches the remote.

## Done when

The PO's choice for 1 is built and tested on a consumer greenfield; for 2, a parallel wave of three branches lands with each branch's own authorship, or its record states why it could not.
