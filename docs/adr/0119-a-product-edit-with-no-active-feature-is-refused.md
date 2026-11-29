# A product edit with no active feature is refused

> Agent-Pipeline · Sprint Alfred · as of 2026-11-25

> **Accepted as ADR-0119 on 2026-11-25.** Numbered in the act of acceptance per
> [ADR-0069](0069-adr-numbers-are-allocated-at-acceptance.md) Decision 2: this file, its index
> row in `docs/adr/README.md` and its observation-governance classification are one commit.
> Decided by the PO in tiles on 2026-11-25 on the verified greenfield 070_10 finding F23
> (`specs/sprint-alfred-epic/plans/c66-greenfield-timesinks-plan.md`, section "Greenfield 070_10
> reports").

**Status:** accepted (2026-11-25)

**Supersedes:** [ADR-0113](0113-closed-feature-artifacts-are-permanently-write-protected-and-no-feature-product-edits-warn.md)
Decision 2, second bullet (product edits with no active feature are admitted with a warning).
ADR-0113 Decision 1 (closed-feature artifacts are permanently write-protected), the first bullet
of Decision 2 (silent paths between features) and Decision 3 (close-commit compatibility) stay
in force unchanged.

**Narrows:** [ADR-0101](0101-the-stage-0-fast-path-admits-small-changes-with-tests-at-any-rigor.md),
the stage-0 fast path: it applies only while a feature is active.

## Context

Two of the three final greenfield runs reported that after `close-feature` the orchestrating
session could edit product code freely: ADR-0113 made such an edit a warning
(`GUARD-DEVPLAN-NO-ACTIVE-FEATURE`), and the warning did not stop the agent. That leaves EL-01
(the orchestrator writes no production code) without enforcement between features. A read-only
recon of the guard found one shared predicate (`lib/guard-devplan-policy.mjs`), three consumers
(the Edit/Write hook, the shell verdict lane and apply-patch) on all three runners, and showed
that the edit-time guard cannot recognise a stage-0 change, because the `Dispatch: stage-0
(elephant)` trailer exists only at commit time.

## Decision

1. **Refuse, do not warn.** When Pipeline State exists, `gates.dev-plan` is `blocking` and no
   feature is active, an edit to a product path is refused (`exit 2` in the Edit/Write hook,
   `verdict: "block"` in the shell and apply-patch lanes) under the existing code
   `GUARD-DEVPLAN-NO-ACTIVE-FEATURE`. With `gates.dev-plan` set to `warn` the edit stays admitted
   with the warning, as the active-feature branch already does.
2. **What stays silent.** Everything ADR-0113 keeps silent between features stays silent:
   `docs/`, `backlog/`, `specs/`, `.claude/`, `.agent-pipeline/`, `scratch/`, `HISTORY.md`,
   `telemetry/`, the onboarding scaffold paths and configured `exemptPaths`. With no Pipeline
   State (before kickoff), no manifest or `gates.dev-plan` off, the guard admits as before.
3. **Stage-0 only inside a feature.** The stage-0 fast path of ADR-0101 applies while a feature
   is active. With no active feature a small change, stage-0 included, starts a `mini`.
4. **Scope is the tool level.** The refusal covers Edit, Write, NotebookEdit, apply_patch and
   direct shell writes to a product path (redirect, `tee`, a known write target). Opaque scripts
   and package managers stay outside it, as documented for the read-scope boundary, and the
   commit lane gets no gate of its own.
5. **The refusal names a route that runs.** It names starting a feature or a `mini`:
   `pipeline-state.mjs set-feature --id <id> --plan-path specs/<id>/prd.md`, then
   `submit-plan --by <name> --profile mini`, and says that the mini approval needs the PO's
   signature in signature mode. When the profile is still locked to the onboarding intake
   profile (no feature closed yet and the intake did not choose `mini`), it names the PO profile
   change instead of a mini that would be refused.
6. **Same rule in this repository.** Per [ADR-0015](0015-self-application.md) the source
   repository gets no exemption: between epics a feature or a `mini` starts first.

## Consequences

EL-01 holds after a close as well. A small fix after a close costs one mini and one PO signature.
The tests that pinned the warning (the no-active-feature cases of the devplan hook, apply-patch
and policy suites) are restated to the refusal; the silent-path pins stay. Opaque scripts remain
a documented tool-level gap, not a guarded path.

## Addendum 2026-11-29 (candidate 71): the admitted scratch script is read before it runs

**Authority.** PO tile W1, 2026-11-29, on the Claude Code Windows greenfield report
(`specs/sprint-alfred-epic/plans/c71/claude-windows-greenfield-070-12-triage-2026-11-29.md`,
row W1 and section "PO decisions"). Register entry: `docs/state.md`, 2026-11-29.

**Why.** In that run a scratch script file (`node scratch/analysis/t10-write.mjs`) appended to a
product file while no feature was active; the same write through `node -e` was refused. The
shell lane admits exactly `node scratch/<name>.mjs` (AC-207, the draft-phase scratch-script
shape) and never reads the script, so Decision 4's "opaque scripts" gap was open for the one
shape the guard itself admits.

**Decision.** This narrows AC-207 and Decision 4 for that one shape. Before an admitted
`node scratch/<name>.mjs` runs, the shell lane reads the script text, as the control-plane scan
already does. It refuses the run when the text holds a file-system or process write API
(`writeFile*`, `appendFile*`, `rm*`, `unlink*`, `rename*`, `copyFile*`, `cp*`, `mkdir*`,
`truncate*`, `createWriteStream`, `open*` with a write flag, a `child_process` call) together with a
path literal outside `scratch/`. It refuses as well when a write API meets a path the scan cannot resolve
to `scratch/` (a computed path). The refusal reuses `GUARD-DEVPLAN-NO-ACTIVE-FEATURE` when no
feature is active and names the feature or `mini` route of Decision 5; inside an active feature
it names the Goldfish dispatch route. A read-only script, or one that writes only under
`scratch/`, stays admitted. An unreadable or oversized script is refused (fail-closed). Other
opaque scripts (`node <path>` outside `scratch/`, package managers) keep Decision 4 unchanged.

