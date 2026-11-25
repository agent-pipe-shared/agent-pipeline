# Audit and evidence

Agent-Pipeline helps a team retain reviewable delivery evidence. It does not certify compliance, grant an approval, or replace an auditor's assessment. Evidence is useful when it stays bound to the exact candidate and when its limits remain visible.

## What an audit package can contain

- A Verify receipt records the command, candidate commit and tree, individual suite results, and the resulting status. It is evidence of that run, not a statement that every control or legal obligation is satisfied.
- An [Audit Bundle](audit-bundles.md) is a create-only, offline-verifiable copy of a validated Feature Package (see the [Terms](README.md#terms-used-across-these-documents)). Its manifest binds the candidate, policy digest, copied artifacts, and their digests. Signing is a separate operation; what a signature does not establish is stated in [what a successful check means](audit-bundles.md#what-a-successful-check-means).
- The [Evidence Viewer](evidence-viewer.md) makes a static offline projection for review. A broken package is labelled invalid, and a view cannot change governance authority. Use its redacted sharing mode when source paths or other private details should not travel with the report.
- [Governance replay](governance-replay.md) reconstructs a lifecycle timeline from retained, verified events. An incomplete, stale, prefix-valid, or invalid stream is unavailable; the viewer does not turn partial history into an authoritative narrative.

The optional audit and evidence CLIs are explicit local entry points. They do not run merely because a hook runs, and they do not publish a bundle or prove external retention. [Governance event export](governance-event-export.md) is also a separate, policy-sanitized transport observation: delivery receipts are not approval, compliance, or Pipeline authority.

## A safe review path

First complete the planned delivery flow and prepare the Feature Package in
`specs/<feature-id>/` (the feature's folder name under `specs/`). The bundle
`plan` command takes the package's lifecycle manifest
(`specs/<feature-id>/lifecycle.json`) and refuses an invalid package or a
missing candidate binding; it also needs an approved organization policy pack
file, passed as `--pack-file` (see [Audit bundles](audit-bundles.md) and
[Organization policy packs](organization-policy-packs.md)). The shipped core
baseline pack is selected by its id only inside the audit that the feature close
runs for you; the `plan` command does not accept an id. The full layout is defined in the
[canonical artifact topology](artifact-topology.md) (maintainer reference).
Then start with that
package and its candidate-bound Verify receipt. Validate the package before
building a bundle, keep the manifest and source records that an audit needs,
and use the detailed pages above for the exact local CLI contracts. Keep the
human approval record and any external change record in their own authority
boundaries; an audit artifact does not replace either.
