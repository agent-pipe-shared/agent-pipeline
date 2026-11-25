# Documentation map

The reader path is the Newcomer box of the top-level [README](../README.md):
README, Setup, Usage, then the flow guide. Use the rest of this map as
reference; [`overview.md`](overview.md) is a short status page for the `0.7.0`
release line, not a competing front door.

**Command convention:** In user-repository examples, `<plugin-root>` is the
installed directory of the approved GitHub-distributed `pipeline-core` plugin;
`<absolute-plugin-root>` is the same directory written as an absolute path.
`<project-root>` and `<repo>` are the root of the governed repository.
`<feature-id>` is the identifier of one feature under `specs/`.
Run commands from the governed repository unless the example says otherwise.
`<plugin-root>` never means a maintainer checkout. Terms such as PO, Driver and
Feature Package are defined in
[Terms used across these documents](#terms-used-across-these-documents).

## Adoption

- [`../SETUP.md`](../SETUP.md) — routine consumer adoption, prerequisites, and
  later source-maintainer reference.
- [`toolchain.md`](toolchain.md) — every tool the Pipeline needs on a machine
  (required, required to sign, optional) with the install route per platform,
  and the build settings the SBOM of the close reads.
- [`../PIPELINE_FLOW.md`](../PIPELINE_FLOW.md) — route selection, gates,
  recovery, and close. [Deutsche Lesefassung](../PIPELINE_FLOW.de.md).
- [`usage.md`](usage.md) — the normal user journey after a project is ready.
- [`usage.md#assess-architecture-adoption-in-an-existing-project`](usage.md#assess-architecture-adoption-in-an-existing-project)
  — read-only status and proposal before an existing project adopts the
  architecture controls.
- [`overview.md`](overview.md) — the `0.7.0` release status, what to install
  today, and where to start.
- [`v3-consumer-onboarding.md`](v3-consumer-onboarding.md) — detailed
  preview-first migration and the Codex lifecycle V4.
- [`migration.md`](migration.md) — pointer to the current onboarding and V3
  authority upgrade routes in Setup.
- [`onboarding-recovery.md`](onboarding-recovery.md) — exceptional, explicitly
  returned recovery paths after a typed onboarding or migration failure; not
  a routine first-install checklist.
- [`runtime-boundary.md`](runtime-boundary.md) and
  [`runner-support.md`](runner-support.md) — what is shared methodology and
  what the installed runner can actually enforce.
- [`macos-support.md`](macos-support.md) — macOS acceptance status; no native
  macOS support is claimed.

## Enforcement, security, and measurement

- [`enforcement.md`](enforcement.md) — the hook registrations declared by the
  plugin source manifests, per runner event; not an inventory of what an
  installed release enforces.
- [`security-controls.md`](security-controls.md) — scanner/control boundaries,
  framework mappings, waivers, and runtime limits.
- [`cost-and-measurement.md`](cost-and-measurement.md) — what small Greenfield
  trials and Verify receipts actually measure, what remains estimated or
  unavailable, and why they are not a cost forecast.

## Audit and evidence

- [`audit-and-evidence.md`](audit-and-evidence.md) — candidate-bound receipts
  and offline evidence viewing; artifacts are not compliance
  certification or authority.
- [`audit-evidence-overview.md`](audit-evidence-overview.md) — structured index
  of controls, evidence artifacts, human gates, and exception paths for a
  technical or compliance reviewer.
- [`audit-bundles.md`](audit-bundles.md) — create-only, offline-verifiable
  copy of one completed Feature Package's validated artifacts; evidence, not
  a compliance claim.
- [`evidence-viewer.md`](evidence-viewer.md) — static, offline HTML
  projection of one governed Feature Package for reading, not for granting or
  changing authority.
- [`agent-decision-journal.md`](agent-decision-journal.md) — canonical record
  of material, closed agent observations (assumptions, selections,
  verification scope); cannot grant, consume, revoke, or replace human
  authority.
- [`governance-replay.md`](governance-replay.md) — read-only local
  reconstruction of the canonical lifecycle event stream into per-dispatch
  timelines; non-authoritative.
- [`governance-event-export.md`](governance-event-export.md) — one-way,
  non-authoritative projection of governance events to an external
  destination under an explicit, field-limited policy.
- [`external-traceability.md`](external-traceability.md) — provider-neutral,
  sanitized references binding a Pipeline artifact to an external system
  object, with credentials and coordinates kept out of the reference.

## Product and governance reference

- [`operating-model.md`](operating-model.md) — normative roles, lifecycle,
  review, evidence, and human authority.
- [`design-decisions.md`](design-decisions.md) — background on the "why" behind
  the method; a reference page that is not updated with every release.
- [`whats-new-0.7.0.md`](whats-new-0.7.0.md) — what the `0.7.0` release
  candidate adds, what its greenfield runs changed, and what stays open.
- [`whats-new-0.6.0.md`](whats-new-0.6.0.md) — what was new in the `0.6.0`
  release: product scope, release boundary, and non-claims at that time.
- [`whats-new-0.5.0.md`](whats-new-0.5.0.md) — what was new in the `0.5.0`
  release, for users coming from `0.4.x`.
- [`licensing.md`](licensing.md) — the Public Core license (SUL-1.0 with the
  Agent-Pipeline Additional Permission).
- [`change-control.md`](change-control.md) — promotion gate that reconciles
  Pipeline human authority with an authenticated external change receipt.
- [`organization-policy-packs.md`](organization-policy-packs.md) — governance
  floors and document-publication rules an organization pack can add on top of
  the Pipeline's own authority, without creating a second authority system.

## Operations and reference

- [`parallel-work.md`](parallel-work.md) — how parallel delivery is kept
  apart and integrated. Sprint promotion is covered in the
  [flow guide](../PIPELINE_FLOW.md).
- [`observation-intake.md`](observation-intake.md) — public observation intake,
  privacy routing, triage, and backlog-link governance.
- [`github-issue-operations.md`](github-issue-operations.md) — project-scoped
  GitHub login, issue operations, and safety boundaries.
- [`design/README.md`](design/README.md) — optional design pre-stage.
- [`deploy/README.md`](deploy/README.md) — optional release/promotion adapter.

## Maintainer reference

Classified as maintainer material.

- [`po-human-approval.md`](po-human-approval.md) — the one-time external-key
  setup and the bounded human signing commands; agent-side preparation remains
  agent work.
- [`human-authorization-inventory.md`](human-authorization-inventory.md) —
  reference inventory of every Pipeline authority mechanism and its limits.
- [`codex-onboarding-threat-model.md`](codex-onboarding-threat-model.md) —
  trust boundaries and residual risks for the Codex lifecycle V4.
- [`phoenix-governance-threat-model.md`](phoenix-governance-threat-model.md) —
  governance and external-action threat model.
- [`nova-execution-plane-threat-model.md`](nova-execution-plane-threat-model.md)
  — execution-plane scope, evidence, and intentionally excluded claims.
- [`adr/`](adr/) — durable decisions and rationale.

## Terms used across these documents

- **Agent-Pipeline** — the product name.
- **PO** — Product Owner, the human who decides.
- **Coordinator / Elephant** — the same role: the long-lived main session that
  dispatches work. Prose uses Coordinator; the README and the flow also use its
  role name, Elephant.
- **Driver** — the onboarding driver of the public Pipeline-start path: it
  inspects the directory and returns the next structured action.
- **Trust anchor** — the one-time human-approval key setup that a project on
  the default `signature` approval mode needs before its first signature-path
  gate; see [Setup](../SETUP.md#human-approval-key-one-time-setup).
- **Feature Package** — the validated artifacts of one governed feature, kept
  under `specs/<feature-id>/` with a lifecycle manifest; an Audit Bundle is a
  copy of one.
- **Greenfield** — a new project that starts from an empty directory.
- **OKF** — the format of the machine-readable architecture map of the
  forthcoming `0.7.0` line.
- **EARS** — the sentence-template style for acceptance criteria that a spec
  uses so each criterion can be linked to a test.
- **Candidate** — two meanings: the *release candidate* is a version that is
  not yet released (`0.7.0` today); the *candidate commit* is the commit under
  verification, to which receipts and reviews are bound.
- **V3** — the current Pipeline generation: the delivery flow, work profiles and
  routed duties described in the [flow guide](../PIPELINE_FLOW.md). An older
  project can still run on the V3 authority and be upgraded in
  [Setup](../SETUP.md).
- **V4** — the current Codex onboarding lifecycle, described in
  [`v3-consumer-onboarding.md`](v3-consumer-onboarding.md); it applies to Codex
  projects only.
- **Verify** — the deterministic check run (tests, security scans, lint) that
  produces a receipt bound to one commit. The final full Verify is part of every
  delivery, not only of a release; the modes are explained in [Usage](usage.md).
- **Calibration** — the project's recorded settings (rigor, work profile,
  handover file, gate strengths) that tell the Pipeline how strict to be for
  that project.
- **Gate** — a point where work stops until a check or a human decision has
  passed. Examples are the design approval, the push approval and the final
  acceptance.
- **F0 / F0A** — the two stop states `pipeline-start` reports when a directory
  has no Pipeline setup yet. F0 (`onboarding-required`) is a fresh, empty
  directory; F0A (`adoption-required`) is an existing project that is being
  brought under the Pipeline. [Setup](../SETUP.md) step 1 describes both.
- **Advisor** — an on-demand, read-only consultant for one concrete question,
  used only after the Advisor and Critic export consent. It is never a gate and
  does not replace the Critic.
- **Critic** — the independent, read-only code reviewer with a fresh context.
- **Readiness reviewer** — the fresh, read-only reviewer that reads the
  requirements and the spec before the design approval. It is the third reviewer
  kind, next to the Critic and the Advisor.
