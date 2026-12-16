# Kickoff intake, the durable design package, and document quality

Load this when a project is pristine, when a first `kickoff plan` is about to
run, when material design input has arrived, or when a design package is being
created or promoted. The core keeps the check that puts you here; everything
below is what to do once you are in one of those states. It was moved out of
the core verbatim (BOOTMOD-1): the core is read at the start of every session
and pays for every byte, including the sessions that never reach a kickoff.

A genuinely pristine repository's `v4Inspection` status is no longer
`kickoff-required` in current code: since commit `10e1b6a0`, that branch
always routes instead to `intake-required`, `intake-design-questions-
required`, or `bootstrap-binding-required` (`kickoff-required` survives only
as an unreachable-in-practice safety net for a drifted state the design does
not otherwise describe). If the observed status is one of those three, read
this file once for the PO questions and the quality bar, then continue in
`references/intake-generate-design.md` and do not come back here from it.
That is the coordinator flow a fresh repository now actually routes toward;
it hands off into the same promotion transaction this file documents below. A repository already mid-kickoff under the old model
(`kickoff apply` already ran, `kickoff promote` has not) never reaches that
branch at all — its continuity is already valid, so it keeps following the
rest of this file untouched.

A pristine project's first commits mix two different kinds of file: the
onboarding transaction's own pipeline-scaffolding output (`.claude/settings*`,
guard/hook configs, and any other pipeline-authority file it writes) and the
first feature code the PO actually asked for. Commit those separately —
scaffolding in its own commit(s), never bundled into the same commit as
feature code. A later Critic dispatch escalates to the heavier T1 review tier
whenever the reviewed diff touches "architecture/guardrail/security
surfaces — hooks/, agents/, .claude/settings*, permission/guard config,
guardrails/, policies/, secrets/auth/credentials, or A/G/S-marked `riskZones`
from the calibration" (`skills/critic-review/SKILL.md`), regardless of
whether anything else in that diff has real security surface. A scaffolding
file riding along with ordinary feature code forces that heavier tier onto
work that needed only the standard review.

Before the first scaffolding commit, prepare a Conventional Commit message
file in ignored `scratch/`. A bootstrap message can use:

```text
chore(pipeline): initialize project scaffolding

Dispatch: stage-0 (elephant)
AI-Assisted: true
```

Keep these two trailers together at the end of the message. Provider
`Co-Authored-By` trailers are refused. Later dispatched work uses its actual
dispatch attribution. Approved `mini` direct product commits still carry `Dispatch: stage-0 (elephant)` and `AI-Assisted: true` (they are simply exempt from the 3-file / 60-line Stage-0 cap once the `mini` plan is approved in implementation). Run ordinary `git commit --file <message-file>`
through the installed hooks. A commit creates no plan approval; implementation
paths still require the approved lifecycle, and protected authority changes
retain their exact integration authorization.

The installed `commit-msg` hook measures a `Dispatch: stage-0 (elephant)` commit against the ADR-0101 bound (3 files, 60 changed lines).
For that commit alone the files the Pipeline generates do not count: `AGENTS.md`, `CLAUDE.md`, `GEMINI.md`, `.gitignore` and
`.gitattributes` at the repository root, `.claude/settings.json` (and everything under `.claude/` and `architecture/`), plus the fixed path set the onboarding and runtime initialization write
(`lib/onboarding-scaffold-paths.mjs`): `pipeline.user.yaml`, `project/consumer-verify.mjs`, `project/critical-human-proof.json`, `README.md`,
`backlog/README.md`, `VERSION`, `third-party-licenses.json`, `telemetry/costs.md`, and on Codex projects `.codex/config.toml` and `.codex/agents/*.toml`. Stage every target the apply reports and commit them together: that
scaffolding commit passes without `--no-verify`. After committing, verify with `git status --short` that none of `.claude/settings.json`, `.codex/*`, or `telemetry/costs.md` remains untracked (leaving them untracked causes `ONESHOT-VERIFY-RED` at close, the guard blocks `mv`/`rm` on `.claude/settings.json`, and committing `.claude/settings.json` or `.codex/*` after Critic invalidates Critic carry-forward). Product code, scripts and tests stay bounded, so a commit that adds them as well is refused
when that product part alone is over the bound.

Neither `kickoff apply` nor `kickoff promote apply` (`applyOnboardingKickoff`/
`applyOnboardingKickoffPromotion`, `lib/onboarding-continuity.mjs`) ever
touches Git — by design, the same as the onboarding transaction referenced
above never touches it either (`project-onboarding-v3.mjs`'s
`applyProjectOnboardingV3`). When one of those calls reports status `applied`,
its own written targets are exactly what must be staged and committed next; a
`ready`-status onboarding that leaves them untracked is not actually done. For
`kickoff apply` that is `docs/state.md` (or whatever path
`.claude/pipeline.json`'s `handover` field names — `docs/state.md` by default)
plus the provisional PRD/Spec pair it just wrote,
`specs/<feature-id>/prd_<feature-id>.md` and `specs/<feature-id>/spec.md`
(`<feature-id>` is `kickoff-<goal-hash>` at this stage). For `kickoff promote
apply` it is the same `docs/state.md` (now updated) plus the promoted
package's `specs/<promoted-directory>/prd_<short-topic>.md`,
`specs/<promoted-directory>/spec.md`, and
`specs/<promoted-directory>/design-input.md`.

Bootstrap questions are answered before any artifact is written. The
project's operator-facing language is decided by what the PO answers, never
inferred from the greeting, the repository's contents, or the runner's
locale — rewriting an already-authored PRD, Spec, or handover in another
language afterwards is the expensive path. Ask it together with the goal and
profile below, before the first artifact is drafted, in plain language —
problem, options, cost, recommendation — never a bare setting name: *"Which
language should the PRD, Spec, and this project's working documents use —
English or German? English is the more portable choice outside a
German-speaking team; German reads naturally if that is how the team already
works, at the cost of a still-English document scaffold underneath either
way. Recommendation: match the language you would already write the PRD
in."* Bind the answer into `<!-- po-language: (de|en) -->` before drafting.

A language already recorded at the onboarding consent step is not asked again
here: do not re-ask it, reuse the recorded value for the `po-language` binding.
The first onboarding round collects that language together with the initial
answers and the intake consent values in ONE PO turn (G15, D210); see "PO turns
before the first design draft" in `intake-generate-design.md`.

For a hosted (non-Pipeline) project, the document language defaults to that
recorded consent language and is not a separate default question. It is asked
only on request: when the PO says the team, PO, or target audience needs the
PRD/Spec in a different language — French, Chinese, any language — name it, and
that is what gets written; the provisional kickoff scaffold above always stays
bound to the operator-facing answer. Bind that language's
lowercase two-letter code directly into the same `<!-- po-language: ... -->`
marker while drafting the promoted document — exactly the binding instruction
above, just no longer restricted to `(de|en)` in wording. Whatever language is
chosen, the document's own structure and section headings stay in English
underneath either way, exactly like the still-English scaffold above: only
prose content is translated, never the machine-oriented section headings — no
validator anywhere reads heading text, so this is a documentary convention,
not an enforced schema.

Write the chosen language with its own characters from the first draft, never
transliterated: German with `ä`, `ö`, `ü` and `ß`, not `ae`, `oe`, `ue` and
`ss`. A transliterated Spec has to be rewritten by hand afterwards (a script
that converts it is a new tool call the lifecycle may refuse before the project
is ready), which costs a full second write of the document.

Two different guard-drift refusals can hit this same PRD-authoring step in a
row — a `PO-GATE-PRD-LANGUAGE-MISMATCH` on the marker, then a separate
`projection-drift` refusal right after that repair — and they are DIFFERENT
failure classes with different repair tools, not the same repair path run
twice. The language mismatch is cleared by `po-gate-profile-repair.mjs plan
--root <project-root> --human-facing <de|en>`, then `po-gate-profile-repair.mjs
apply --root <project-root> --human-facing <de|en> --plan-sha256 <sha256>
--activate` with the digest the plan step reports. Re-running that same
repair for the `projection-drift` refusal is a no-op: it never touches the
runtime-manifest generation step that is actually out of sync. The
`projection-drift` refusal is cleared instead by `project-onboarding-v3.mjs
plan-repair --root <project-root> --intent <onboarding|bootstrap|session|
dispatch> [--runner claude|codex]`, then `project-onboarding-v3.mjs
apply-repair --root <project-root> --plan-sha256 <sha256> --activate` with the
digest the plan-repair step reports.

Before the first `kickoff plan`, obtain both a single-line project goal and an
explicit PO profile: `epic`, `feature`, or `mini`. Ask for them together when
the project is pristine; if the user supplied only a goal, ask for the profile
before continuing. Give the PO the concrete differences upfront (from `lib/profile-comparison.mjs` `formatProfileComparison({ language })`, matching `de` or `en`):
- `mini`: direct Elephant implementation with no line/file cap once approved (optional Goldfish slicing/dispatch permitted); low-risk Critic skip (`skipped-mini-low-risk`), and when architecture, guardrails, security, or critical zones are touched the PO can actively choose in chat between independent Critic or a one-shot waiver (`--waive-mini-critic` → `waived-by-po-mini`, bound in the single final acceptance signature, ADR-0129); 1 Ed25519 design-approval signature at present-plan + acceptance/push signature in signature mode (chat approval only in chat mode); Verify & security-scan mandatory.
- `feature`: Goldfish dispatch from first implementation edit; PRD/Spec + Advisor/Readiness review; independent Critic mandatory; start + Close+Push signatures in signature mode; Verify & security-scan mandatory.
- `epic`: cross-package initiative; Goldfish dispatch from first edit; full PRD/Spec + Advisor/Readiness + architecture design; independent Critic mandatory; start + Close+Push signatures in signature mode; Verify & security-scan mandatory.
Recommendation: `feature` unless the work is visibly cross-package or
trivially small.
When configuring the Verify command, prefer explicit test paths or globs (e.g. `node --test tests/*.test.mjs`) rather than bare `node --test` so untracked files under `scratch/` are never picked up as tests, and ensure `.gitignore` includes `node_modules/` and `dist/` early in JS/web projects.
- **Browser verification capability (web/UI projects):** check `browser-evidence-preflight.mjs` during Design so Playwright, the system Chromium/Chrome/Edge headless fallback (`systemBrowserFallback`), or a manual PO check is agreed upfront before implementation rather than discovered at Verify.
- **Foundational ADR on greenfield architecture (`feature`/`epic` only):** when materializing greenfield architecture under `feature` or `epic`, propose at least `ADR-0001` capturing the foundational architecture, persistence, and offline-behaviour decision. Under `mini`, do not run `bind-adr-proposals.mjs` or add a `pipeline-design-decision-bindings` block (record concise decision notes directly in the PRD/Spec and keep `adrReferences: []`).
- **Parallel-by-default module cut (`feature`/`epic`):** when a feature has three or more independent domain responsibilities, design disjoint module `ownedPaths` above a thin shared core and declare explicit `dependsOn` so `slice-queue.mjs wave` fans out parallel Goldfish worktrees by default instead of serializing on a single shared file or monolith.
- **Mini express plan & architecture evolution (ADR-0130):** for `mini` features, prefer the one-input express route instead of hand-writing separate PRD/Spec/architecture JSON boilerplate: write one compact `pipeline.mini-plan-input.v1` JSON under `scratch/`, run `node <plugin-root>/scripts/prepare-mini-plan.mjs --by <name> --input scratch/<file>.json` (generates digest-bound `spec.md` + `prd_<id>.md`, auto-derives/inherits/merges architecture for greenfield, closed-predecessor, or adopted repositories, validates before PO signature, and runs `set-feature` → `submit-plan --profile mini` → `present-plan`), obtain the 1 PO approval, then run `approve-plan --mini-plan-approval-request <req> --enter-implementation` (or `--by <PO> --enter-implementation` in `chat` mode; add `--verify-command "<cmd>"` on unconfigured greenfield) or `enter-implementation` directly. On adopted repositories (`architecture/adoption-state.json`, no receipt), adding a module via an additive `pipeline-architecture-design` block in the PRD materializes through `materialize-architecture` after the single PO design signature (preserving `architecture/baseline.json` untouched — no GS-17 override or separate adoption-renewal signature needed).
Never infer, silently select, or retrospectively claim a profile from the
amount of text, an assistant's preferred route, or a model preflight. The
profile is a PO input, not a second confirmation for an already authorized
local onboarding transaction.
- **Follow-up `--by` attribution:** on follow-up `mini`/`feature` runs in an already-onboarded repository, reuse `git config user.name`, the prior feature's recorded actor, or `Coordinator` for `--by` directly — never ask the PO a separate turn to confirm git or protocol attribution.

**Self-check before sending the first bootstrap question:** state, to
yourself, the full list of bootstrap questions this step needs answered —
language, goal (if not already supplied), and profile, plus any other
still-open bootstrap question this session has identified — and confirm that
list is complete before composing the message. Never send a question from
that list, then wait for its answer before asking the next one; all of them
go into ONE message, together, before any is answered. Sending them one at a
time is the failure this self-check exists to catch.

The exact invocation shape for `kickoff plan`/`kickoff apply` (guard-enforced,
`guard-lifecycle-ready.mjs` `sanctionedOnboardingArgs`; CLI usage at
`project-onboarding-v3.mjs:56`):

```
node plugins/pipeline-core/scripts/project-onboarding-v3.mjs kickoff plan \
  --root <project-dir> --goal <text> --language <de|en> [--runner claude|codex]
node plugins/pipeline-core/scripts/project-onboarding-v3.mjs kickoff apply \
  --root <project-dir> --goal <text> --language <de|en> \
  --plan-sha256 <sha256> --activate [--runner claude|codex]
```

`--language <de|en>` is mandatory and sits in this exact fixed position
between `--goal <text>` and (`--plan-sha256`/end) — no reordering tolerance;
the CLI itself rejects a missing value ("kickoff plan/apply requires
--language <de|en>") and the guard's allowlist checks the same position
byte-for-byte. `--profile` is NOT a valid flag for `kickoff plan`/`kickoff
apply` — it belongs only to `kickoff promote` (see below); the guard's
exact-length match rejects any invocation that adds it here.

The transaction-created `specs/kickoff-*` files are provisional bootstrap
anchors, not the standard long-term design location. Once material design input
exists, create the normal design package before presenting a planning result
or proposing a restart, then use the sanctioned kickoff-promotion flow. Its
directory is `specs/<id>/`, where `<id>` is the `--id` of the promotion:
lowercase letters, digits and single hyphens only, with a date prefix only in
the hyphen form `YYYY-MM-DD-short-topic`, never an underscore. The directory
name equals the feature ID because the feature package registrar binds
`specs/<featureId>/`. Use `prd_short-topic.md`, `spec.md`, and `design-input.md`.
Never overwrite an existing package; choose an unambiguous suffix after a
readback. The promotion's `--profile`, feature ID, plan/PRD/Spec paths must
bind to that package exactly.

Treat that named package as a pre-authority staging set: write and review its
PRD, Spec, and `design-input.md` there first, then run `kickoff promote plan`
and only its digest-bound `kickoff promote apply` to bind the PRD/Spec in State
and the source-evidence path/hash in the same immutable continuity transaction.
The exact invocation shape (both subcommands take the same flags; `apply` adds
`--plan-sha256` and `--activate`):

```
node plugins/pipeline-core/scripts/project-onboarding-v3.mjs kickoff promote <plan|apply> \
  --root <project-dir> --profile <epic|feature|mini> --id <id> \
  --plan-path <path> --prd-path <path> --spec-path <path> \
  --design-input-path <path> [--runner claude|codex] \
  [--plan-sha256 <sha256>] [--activate]
```

`kickoff promote plan`/`apply` additionally enforce, at the continuity layer
(`lib/onboarding-continuity.mjs`, `promotionInput`/`promotionArtifacts`),
three constraints not visible in the flag list above:

- `--plan-path` must be byte-identical to `--prd-path`, and that path's
  basename must match `prd_*.md`, else `KICKOFF-PROMOTION-PLAN-NOT-PRD`:
  "promotion plan must be exactly the promoted prd_*.md".
- `--id` must be a new feature id and must not start with the literal prefix
  `kickoff-`, else `KICKOFF-PROMOTION-INPUT`: "promotion feature id is
  invalid".
- The files named by `--prd-path`, `--spec-path`, and `--design-input-path`
  must already exist on disk before `kickoff promote plan` runs, else
  `KICKOFF-PROMOTION-AUTHORITY`: "promotion PRD, specification, and design
  input must already exist".

Never edit the active provisional
`specs/kickoff-*` PRD/Spec, or any already bound PRD/Spec, merely to add richer
design documentation. Do not invoke a repair, generic continuity CAS, manifest
repair, or hash-rebinding cascade solely because a new design package was
created. After promotion, a material change to a bound PRD/Spec follows the
ordinary reviewed planning/rebind path; it is not a document cleanup.

`prd_short-topic.md` must carry `<!-- po-language: xx -->`, where `xx` is any
lowercase two-letter language code (not restricted to `(de|en)` — see above),
exactly once on its own line, and
`<!-- technical-spec-sha256: <sha256-of-spec.md> -->`.

`design-input.md` is a provenance record, not a conversation dump and not a
copy of the material. It records the capture date, a "Private source" block
(per chunk sha256, byte length, receive time) and the design question texts.
The captured material and the recorded answers stay in the private intake
store; the agent reads them from the git-ignored authoring copy
`scratch/intake/<featureId>/material.md`. When no copy was written
(`authoringCopy.code`), add `scratch/` to `.gitignore` and replay generation
(`references/intake-generate-design.md`). The PRD and Spec both carry a
`Source:` line (the `design-input.md` path and sha256); the PRD's "Sanitised
input summary (agent-authored)" section holds the faithful, sanitised
structured extraction of the material input (context, goals/non-goals,
requested behaviour, constraints, risks, open questions, and stated
decisions), and the PRD and Spec carry a compact traceability table from its
sections to their requirements/decisions. Preserve the user's specificity;
never collapse a detailed design into the initial one-line goal. Never
persist names of private persons, private identifiers, credentials, host
paths, URLs, commands, raw quotes or raw transcripts; when material, record
only a redacted statement and a safe digest/reference. Tracked `docs/state.md` and handover notes use role labels (e.g. `PO`, `Maintainer`) rather than personal real names or private e-mails.

The source-evidence file is immutable after its PRD/Spec reference is bound.
If the design input materially changes, create a new safely named evidence
version and promote/rebind it through the ordinary planning change, rather than
rewriting an old evidence file and provoking authority-hash drift.

The one exception is privacy. A `design-input.md` generated from the private
intake that holds a private identifier, and so cannot be committed, is never
edited by hand: in a draft package run `pipeline-state.mjs
recapture-design-input`, then the same command with `--plan-sha256 <digest>`
from its plan. It regenerates the file with the current projection and records
a new capture beside the old one. `reopen-design` records no capture. The PRD,
the Spec and their reviews stay as they are, and the changed file appears as an
unreviewed source delta at the design approval.

For material input, replace the bootstrap placeholders with a useful PRD and
Spec before a normal plan gate. The PRD covers problem/users, outcomes,
success measures, scope/non-goals, testable-acceptance requirements,
assumptions/risks/open questions, and user-flow decisions. The Spec covers
linked source evidence, architecture, component responsibilities,
interfaces/state/data, operational constraints, test/verification approach,
and PRD-to-Spec traceability. Every user-facing acceptance criterion in the Spec
names its journeys and state transitions and the actual effect asserted
(`Journeys:` and `Asserts:` clauses); the plan
hand-off refuses a Spec that does not (`PLR-HANDOFF-NO-JOURNEY`). The two clauses sit inside the
criterion text (a table cell or an indented continuation line), for example: `| AC-3 | WHEN the
user reloads the page, THE SYSTEM SHALL keep every entry. Journeys: add from the start page and from the
standalone view; reload in the middle of adding; a second add after an error. Asserts: the stored list
still holds the entry, not only that the text shows it. | named suite |`; a criterion no user sees is tagged `[not user-facing: <reason>]`. The Spec's plan
is sliced vertical first: one thin
end-to-end path for the most important journey, then widened journey by journey,
never all of one horizontal layer before the next. Cover every material input
completely. The depth follows the feature's complexity: once the module and
criterion counts are known, run `node plugins/pipeline-core/scripts/design-size-budget.mjs
--profile <feature|epic> --modules <n> --criteria <n>` and write to that budget;
`present-plan` later prints the measured size against the same budget. A large
domain (for example a banking CRM with many modules and criteria) gets a
comprehensive PRD and Spec per phase, and a small feature gets a short one. Going
over the budget is allowed when the reason is told to the PO. A short initial goal
is not a reason for a thin PRD/Spec. When the initial goal is short relative to
that coverage list, treat the gap as a prompt to ask the user follow-up questions
against it before drafting, not as license to write a thin PRD from the goal alone.
If the input describes an ordered user flow,
state transition, branching, event handoff, or workflow,
include a valid Mermaid flow/sequence/state diagram wherever it materially
clarifies that flow (normally the PRD user flow and/or the Spec execution
flow), with a syntax self-check. Skip a decorative diagram when no flow
exists.
