# Mini-profile express plan preparation and follow-up architecture evolution

> Agent-Pipeline · Sprint Alfred · as of 2026-12-11

> **Accepted as ADR-0130 on 2026-12-11.** Numbered in the act of acceptance per
> [ADR-0069](0069-adr-numbers-are-allocated-at-acceptance.md) Decision 2. Decided by the PO on
> 2026-12-11 (Option A).

**Status:** accepted (2026-12-11)

**Relates to:** ADR-0085 (single PO design-approval ceremony), ADR-0106 (signed product acceptance),
ADR-0128 (Candidate 77 decisions), ADR-0129 (mini-profile PO Critic waiver).

## Context

Two recurring friction classes appeared in consumer runs using the slim `mini` work profile and
follow-up features on already-materialized repositories (`architecture/design-materialization.json`
present):

1. **Follow-up architecture failures surfaced only after PO signature and blocked routine `mini`
   changes:**
   - `inspectArchitectureDesignDraft` returned `{ ok: true, required: false }` as soon as the fresh
     greenfield scaffold was replaced by a materialized architecture, skipping all validation of a
     follow-up PRD's `pipeline-architecture-design` block at `submit-plan`. Schema, scope, module, or
     extension errors surfaced only at `materialize-architecture` / `set-phase implementation` after
     the PO had already signed, forcing `reopen-design` and a second signature.
   - `predecessorModuleKept` (K-13) allowed existing predecessor modules to grow only
     `allowedDependencies`, `publicContracts`, and `verificationEntryPoints` — not `ownedPaths`. In a
     lightweight `mini` follow-up that adds a single file to an existing module, any `ownedPaths`
     addition failed with `ARCHITECTURE-DESIGN-RECEIPT-STALE`. Authoring a follow-up block by hand
     also required byte-identical duplication of every predecessor module.
   - When a follow-up `mini` feature omitted the architecture block to inherit its closed
     predecessor, `requireScopeCoverage` failed with `ARCHITECTURE-DESIGN-SCOPE-MISMATCH` whenever
     the predecessor's `disposition.scope` had named its own `specs/<predecessor>/...` path instead
     of `specs/`.
   - On greenfield repositories, `mini` still required hand-authoring the full
     `pipeline-architecture-design` JSON block and running separate `materialize-architecture` +
     `set-phase implementation` commands.
2. **Long multi-step PRD/Spec ceremony for small `mini` tasks:**
   - Starting a `mini` task required authoring two separate formal Markdown documents
     (`specs/<id>/spec.md` and `specs/<id>/prd_<id>.md` with language/acknowledgement/spec-digest
     markers and optional architecture JSON), committing, and running 5–6 sequential CLI commands
     before and after the single PO approval (`set-feature`, `submit-plan`, `present-plan`,
     `approve-plan`, `materialize-architecture`, `set-phase implementation`).
   - Additionally, `enter-implementation` (`handleStateVerb_39`) called
     `inspectArchitectureEntryReadiness` with positional arguments instead of its options object and
     checked `readiness.status === "materialization-required"` instead of
     `readiness.code === "ARCHITECTURE-MATERIALIZATION-REQUIRED"`, so its real architecture
     materialization branch never triggered in production.
3. **Adopted (brownfield) repositories adding a module forced three extra PO signatures:**
   - On repositories with `architecture/adoption-state.json` and no
     `architecture/design-materialization.json`, `materialize-architecture` was a no-op, forcing
     agents to hand-edit GS-17-protected `architecture/fitness-model.json` (Guard Override signature
     #1), which triggered Fitness Class 9 (`profile-drift`) demanding an adoption renewal signature
     (#2), after which `guard-devplan` blocked `architecture-adoption.mjs apply` on Windows path
     spellings / `--root .` / case-sensitive `realpathSync` checks (Guard Override signature #3),
     all before the feature's own design-approval signature (#4).
   - `ADOPTION_TEXT` in `command-catalogue-core.mjs` also rejected non-ASCII letters (such as German
     umlauts) in `--rationale`.

## Decision

1. **Pre-signature follow-up architecture validation for all profiles:**
   - When `architecture/design-materialization.json` exists, `inspectArchitectureDesignDraft`
     validates the draft PRD **before** `submit-plan` writes State or requests PO approval:
     - If the PRD contains a `pipeline-architecture-design` block, it runs
       `parseArchitectureDesign`, `requireScopeCoverage`, `requireModuleChecks`, predecessor
       compatibility (`additiveExtensionOf` with profile-aware options, or discarded-predecessor
       lineage), and recorded-target drift checks, emitting field-specific diagnostics naming the
       exact incompatible module or field.
     - If the PRD omits the block under `profile === "mini"`, it validates closed-predecessor
       inheritance (intact receipt, intact predecessor PRD, zero target drift, and scope coverage for
       extracted non-plan implementation surface paths) right at `submit-plan`.
     - If the PRD omits the block under `profile === "feature"` or `profile === "epic"`, it refuses
       `ARCHITECTURE-DESIGN-PACKAGE-REQUIRED` before the PO signs.
   - `submit-plan` passes `profile` into `inspectArchitectureDesignDraft` and runs draft validation
     for `mini` whenever either the fresh greenfield scaffold, `architecture/design-materialization.json`,
     or an explicit `pipeline-architecture-design` block is present.
2. **Additive `ownedPaths` growth and plan-path inheritance for `mini` only:**
   - For `profile === "mini"` follow-up designs extending a closed predecessor,
     `additiveExtensionOf(..., { allowOwnedPathsGrowth: true })` permits existing predecessor
     modules to grow `ownedPaths` strictly additively (every earlier `ownedPaths` entry must stay
     present; no predecessor module may be removed; `authorityEffects`, `responsibility`, and other
     fields stay intact; no dependency cycles; recorded targets must remain drift-free).
   - Non-`mini` profiles (`feature`, `epic`) retain the strict K-13 rule unchanged (`ownedPaths`
     remains immutable on closed predecessor modules).
   - When a follow-up `mini` feature inherits a closed predecessor without a design block, the new
     feature's own `authority.planPath` (and `taskScope` equal to `authority.planPath`) is treated as
     covered whenever the predecessor's `disposition.scope` covered `predecessor.planPath` (or
     `specs/`). Any non-planPath `taskScope` outside `disposition.scope` remains refused with
     `ARCHITECTURE-DESIGN-SCOPE-MISMATCH`.
3. **One-input, one-command `mini` express plan preparation (`pipeline-state.mjs prepare-mini-plan`):**
   - Adds a sanctioned `pipeline-state.mjs` verb `prepare-mini-plan --by <name> --input scratch/<file>.json`
     (backed by `lib/mini-express-plan.mjs`) consuming one compact JSON brief
     (`schema: "pipeline.mini-plan-input.v1"`): `featureId`, `title`, `problem`, `paths`, `tests`,
     `criteria`, and optional `architecture` (`mode: "auto" | "inherit" | "extend" | "greenfield"`,
     `moduleId`, `defaultModuleId`, `extendModules`, `addModules`, `rationale`).
   - From that single input, `prepare-mini-plan` deterministically generates compliant,
     digest-bound `specs/<featureId>/spec.md` and `specs/<featureId>/prd_<featureId>.md` (reading
     the repository's configured `language.human_facing`, inserting exact PO-gate markers and
     `technical-spec-sha256`, and formatting normative acceptance-criterion rows).
   - **Automatic architecture handling (`mode: "auto"`):**
     - *Greenfield scaffold:* derives a valid single-module `pipeline-architecture-design` block from
       `paths` + `tests` (no manual JSON block authoring).
     - *Closed predecessor receipt:* inherits cleanly (no block emitted) if all `paths` + `tests` are
       already covered and owned with no explicit module extensions; otherwise merges every closed
       predecessor module verbatim with declared `extendModules` / `addModules` (or single-module /
       `defaultModuleId` `ownedPaths` growth), widens `disposition.scope` to cover `specs/`,
       `architecture/`, and all declared roots, and validates with `parseArchitectureDesign` +
       `additiveExtensionOf(..., { allowOwnedPathsGrowth: true })` before writing anything. If
       multiple predecessor modules exist and an unowned path has no target module, refuses fail-closed
       listing the existing module IDs so ownership is never guessed.
     - *Brownfield / adopted without receipt:* omits the greenfield block and lists `paths` under
       `## Implementation surface`.
   - Validates delivery handoff (`inspectPlanDeliveryHandoff`), architecture draft, and push threat
     model preconditions before committing state transitions, then orchestrates
     `set-feature` → `submit-plan --by <name> --profile mini` → `present-plan --by <name>` in one
     command and outputs `schema: "pipeline.mini-plan-prepared.v1"` with the exact single PO
     approval step (Ed25519 `sign-intent` command in `signature` mode; chat confirmation in `chat`
     mode).
4. **One-command post-approval implementation entry for `mini`:**
   - Fixes `enter-implementation` (`handleStateVerb_39`) to invoke
     `inspectArchitectureEntryReadiness` with its canonical options object, recognize
     `ARCHITECTURE-MATERIALIZATION-REQUIRED`, materialize architecture and enter `implementation` in
     one command, and separate protected calibration tier commits from stage-0 entry commits when
     `--verify-command` is supplied.
   - Admits optional `--enter-implementation` (and `--verify-command <cmd>` with it) on
     `approve-plan` for `mini` profile only (hard-refused on `feature`/`epic` before any State
     write): once `approve-plan` verifies the PO's proof/chat approval and commits State, it chains
     `enter-implementation` outside `approve-plan`'s session-authority boundary so `mini` reaches
     `phase: "implementation"` in one command after the PO's single approval.
   - Updates `pipeline-state.mjs inspect` so an approved `mini` feature whose architecture needs
     materialization (or is ready with verify configured) advertises `enter-implementation` directly.
   - Updates `sanctionedPipelineStateArgs`, `PIPELINE_STATE_COMMANDS`, `PIPELINE_STATE_HELP_VERBS`,
     and `devplan-shell-lane.mjs` so all three runners (Claude, Codex, Antigravity) admit the exact
     closed argument shapes for `prepare-mini-plan` and `approve-plan ... --enter-implementation`
     without weakening the PO gate.
5. **Adopted-repository additive materialization and Windows-safe `architecture-adoption.mjs` guard admission:**
   - On adopted repositories (`architecture/adoption-state.json` present,
     `architecture/design-materialization.json` absent):
     - A PRD without a `pipeline-architecture-design` block retains exact existing brownfield
       behavior (`status: "not-required"`).
     - When a PRD explicitly carries a `pipeline-architecture-design` block (authored for
       `feature`/`epic`, or auto-generated by `prepare-mini-plan` for `mini`),
       `inspectArchitectureDesignDraft` validates it before `submit-plan` against the current
       physical `architecture/map/` + `architecture/fitness-model.json` (preserving every existing
       module per profile rules — strict K-13 for `feature`/`epic`, additive `ownedPaths` growth
       for `mini`, zero dependency cycles, no weakening of `sizeBudgets` / `allowedBoundaryCrossings`),
       and after the single PO design-approval signature, `materialize-architecture` publishes the
       updated map, overview, `architecture/fitness-model.json`, and
       `architecture/design-materialization.json` through the sanctioned writer (preserving existing
       `architecture/baseline.json` byte-for-byte untouched). This replaces 4 signatures (GS-17
       override + adoption renewal + apply override + design approval) with the 1 single PO design
       signature.
   - Fixes `sanctionedArchitectureAdoptionToolArgs` in `lib/guard/command-catalogue-core.mjs` so
     manual `architecture-adoption.mjs prepare|apply|status|propose|check` commands work identically
     on Windows and POSIX: `--root` compares canonically against the project root (admitting `.` and
     Windows separator/drive-case equivalents while still refusing foreign roots), `--request` /
     `--proof` / `--out` accept physical `<root>/scratch/...` paths with `/` or `\` or root-prefixed
     absolute paths using case-insensitive Windows realpath comparison, and `ADOPTION_TEXT` admits
     Unicode letters (`\p{L}`). `architecture-adoption.mjs prepare` also prints the exact ready-to-run
     `apply` command template.

## Consequences

- Follow-up `mini` tasks reduce from ~11 manual steps and 2–3 commits before coding to:
  **1 compact `scratch/` JSON brief → `prepare-mini-plan` → 1 PO approval → `approve-plan ... --enter-implementation` → code**.
- Architecture errors in follow-up features (all profiles) fail fast before the PO signs instead of
  burning a signature and forcing `reopen-design`.
- Existing `feature` and `epic` rules, K-13 predecessor-module immutability, Ed25519 signing
  boundaries, boundary checks, deterministic Verify, Security-Scan, and PO acceptance stay intact.

## Rejected alternatives

- **Bypassing architecture materialization entirely in `mini`:** would desynchronize
  `architecture/map/` and `architecture/fitness-model.json` from the repository's actual files and
  break `architecture-boundary-check.mjs` in Verify and subsequent features.
- **Allowing `ownedPaths` growth on closed predecessor modules for `feature`/`epic`:** would violate
  K-13's stricter module-boundary discipline for larger deliveries without solving `mini`'s
  lightweight workflow needs.
- **Generating `mini` plans outside `pipeline-state.mjs` as an uncatalogued scratch script:** would
  trigger shell/devplan guard refusals across runners instead of using the single sanctioned
  lifecycle command catalogue.
