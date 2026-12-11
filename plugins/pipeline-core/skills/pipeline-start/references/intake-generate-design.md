# The intake-generate/bootstrap-bind coordinator (a fresh repo's actual first path)

Load this when Step 0/V4 onboarding (`project-onboarding-v3.mjs inspect`)
reports `continuity.status: "absent-pristine"` and a `v4Inspection` status of
`intake-required`, `intake-design-questions-required`, or
`bootstrap-binding-required` — never `kickoff-required`. Since commit
`10e1b6a0` (2026-08-19, "route fresh-repo `v4Inspection` to the intake
coordinator"), a genuinely pristine repository (no prior kickoff transaction
ever ran) is routed HERE, not to the `kickoff plan`/`kickoff apply` path
`references/kickoff-design.md` documents. A repository already mid-kickoff
under the old model (`kickoff apply` already ran, `kickoff promote` has not)
is unaffected: its `continuity.status` is already `"valid"` by the time this
check runs, so it keeps following `kickoff-design.md` untouched. Read
`kickoff-design.md` first for the PO bootstrap questions and quality bar this
flow reuses; this file covers only what differs.

## Why two paths exist

The coordinator (`lib/onboarding-continuity.mjs`, Wave 4 onboarding
coordinator, `specs/wave4-onboarding-coordinator/design.md`) replaces
`kickoff plan`'s single-shot goal/profile prompt with a longer, structured
intake conversation — consent, one or more material-input captures, one
bundled round of design questions — before anything is written, then
deterministically derives a staging PRD/Spec/design-input package from that
already-durable conversation rather than asking the agent to draft it from a
short goal string. The final step then binds that staging package through
the exact same promotion transaction `kickoff promote apply` uses (see
"Handoff" below) — the two paths converge, they do not produce different
kinds of authority.

## Step sequence

Each step is a `v4Inspection` status with a `nextAction.guidance` string
already explaining what to ask/call; this table is the map connecting those
individually-scoped nudges into the whole flow, and the state each command
requires:

**Every mutating command below needs `--activate`, without exception.** It is not
optional and it is not a flourish: `guard-lifecycle-ready.mjs` admits these
commands only in their exact declared shape, so one omitted `--activate` is
refused as `GUARD-LIFECYCLE-NOT-READY` — and the refusal's own recovery points
back at the inspection that emitted the instruction, which is an unbreakable
loop from inside the session. This table used to omit it for three of the five
commands; a live Codex greenfield run on 2026-08-27 followed the table exactly
and could not complete onboarding at all (NVA-INTAKEARGV-1). The authoritative
shape is `MUTATING_ONBOARDING_ARGV_SHAPES` in
`lib/onboarding-argv-shapes.mjs`, which the CLI, the guard and each
`nextAction.guidance` string all now render from.

| `v4Inspection` status | checkpoint `transactionState` | command |
| --- | --- | --- |
| `intake-required` | absent, or consent not recorded | `intake-consent-apply --root <root> [--git-author-name <name>] [--git-author-email <email>] [--language <de\|en>] [--profile <epic\|feature\|mini>] --granted --activate` (fields already known may be omitted; filled on a later call; on a fresh project this command is the `precedingApplyAction` of the merged first-round ask, see below) |
| `intake-required` | `collecting` | `intake-capture-apply --root <root> --text <verbatim PO message> \| --text-file <repo-relative path> --activate` — once per PO message, repeated until the PO signals they are done describing the project |
| `intake-design-questions-required` | `design-questions-pending` | `intake-design-questions-apply --root <root> --answers-json <JSON array of {question, answer}> \| --answers-file <repo-relative path> [--answers-file-sha256 <sha256>] --activate` — exactly ONE bundled round; a second round with different answers is refused |
| `intake-design-questions-required` | `ready-to-generate` | `intake-generate-plan --root <root>`, then digest-bound `intake-generate-apply --root <root> --plan-sha256 <sha256> --activate` |
| `bootstrap-binding-required` | `generated` | `bootstrap-bind-plan --root <root>`, then digest-bound `bootstrap-bind-apply --root <root> --plan-sha256 <sha256> --activate` |

**Use `--text-file` whenever the PO's message contains a newline.** The closed
Pipeline shell grammar refuses any command carrying one, so a real multi-line
design document cannot be passed through `--text` in any quoting — write it to a
file under `scratch/` first and pass that path. The file must resolve inside the
project root. Exactly one of `--text` / `--text-file` is accepted per call.

**Answers from a file.** `intake-design-questions-apply` and its `-replace`
variant take the bundled answers either inline (`--answers-json`) or from a
file (`--answers-file <repo-relative path>`), never both. The file is the
default route: write the answers to `scratch/design-answers.json` and run the
returned `fileApplyAction`. A shell command carrying answers with parentheses,
a dollar sign or a backtick is refused as a possible hidden push, and a
multi-line array fails for the same reason as `--text-file`. The optional `--answers-file-sha256
<64 lowercase hex>` refuses the call unless it equals the SHA-256 of the file's
raw bytes; it is accepted only together with `--answers-file`. The file route
follows the same rules as the inline one, including "exactly ONE bundled round".

The consent step asks for the same PO inputs `kickoff-design.md` requires
before any artifact is written — operator-facing language and PO profile —
plus the repository's git author identity, gathered together rather than as
a separate blocking question later.

**PO turns before the first design draft (G15, PO decision D210; C92-B3 one-reply defaults).** The first
round is ONE PO turn on every runner. Present every pre-filled `reviewedDefaults` value (detected `git config` author name/email, approval mode, language, declined Advisor export, profile) in ONE compact default summary and offer **"confirm defaults"** / **"alle Defaults übernehmen"** so the PO can confirm the whole first round in one reply (changing only individual items as needed) instead of answering seven separate questions. While the intake consent is still
unrecorded, the initial-answers ask (git author, human-approval mode, Advisor
export consent, language) also carries the consent values — the PO profile
and, on Codex and Antigravity, the first project description — so the PO
answers once. That ask names two existing, unchanged commands in order:
`precedingApplyAction` (`intake-consent-apply`, run FIRST) and then
`applyAction` (the `onboarding-init.mjs` initial-answers command); the one
`de|en` answer fills the language placeholder of both, and consent is applied
only on the PO's explicit consent. Claude keeps material capture separate (its
opaque native turn reference arrives with the PO's next turn), so Claude takes
at most 3 PO turns before the first design draft (merged first round,
material turn, design questions) and Codex and Antigravity at most 2 (merged
first round, design questions). Ask the design questions in one round, each with
your recommendation, and offer "accept all recommendations" as the DEFAULT answer
(C68 D8, the same turn every greenfield run ended up taking): a PO who says
"follow the recommendations" or the like needs no further question. When the
PO adopts your recommendations, record each question with the adopted answer:
`{"disposition":"no-open-questions"}` means no question was open, and an earlier
answer to something else is neither that nor an ADR selection. The `signature`
trust-anchor key ceremony is a
conditional follow-up of the human-approval answer, not one of these turns.
If the consent command is skipped or fails, the ordinary `intake-required`
consent action is published again; nothing already answered is asked twice.

**Push plan and persisted data in the same round (C68 D8).** The design questions
also cover two things a later step otherwise asks again. (1) When a push to a
remote is planned: the remote and branch the push really reaches, and the four
project-judgement questions of the push threat model (what a push releases and to
whom; which rules and consumers depend on that remote; how a pushed commit is
rolled back; which residual risk the generic table does not cover). Calibrate the
remote now (`repository-mode-promote.mjs --to remote-tracked` once the remote
exists) and record the four answers through the sanctioned writer, `pipeline-state.mjs
materialize-push-threat-model --answers-file scratch/push-threat-answers.json` (a JSON
array of the four texts; free text about pushing is refused inline by the shell guard as
a possible hidden push, so the file is the default route; the flags `--answer-1 ..
--answer-4` take short plain answers). An Elephant may not edit
`project/push-threat-model.md` by hand (`GUARD-EL01-STAGE0-EXCEEDED`); the writer
creates the file, or replaces only the generated unanswered judgement block of an
existing one, and never rewrites a file that carries answers or was edited around that
block. Commit the file with the design, so the push later needs no new
remote calibration and no threat-model addendum. (2) For persisted user data: ask
about blocked storage, corrupt stored data, a deliberate clear that must stay
cleared, export, and total-loss / fresh-browser restore directly from the empty
start screen (without requiring an existing record first), so the Spec names and
tests each of them.

## What `intake-generate-apply` writes, and where

`intake-generate-apply` deterministically derives and writes three files
under `specs/<featureId>/` (`intakeDesignDirname()`,
`lib/onboarding-continuity.mjs`) — a pure function of the checkpoint's own
already-durable `consent`/`values`/`materialInput`/`designQuestions`, so a
crash at any point safely re-converges on replay. `specs/` is created if the
repository does not have it yet, which on a greenfield project it will not.

**NVA-INTAKESPECS-1 (PO decision, 2026-08-27):** these files used to be written
to a separate `project/.onboarding-staging/` holding area and promoted later.
That holding area created a second, parallel notion of "the design documents",
and three defects followed from that single fact: the plan-approval route bound
the pre-authority draft AS the project authority while the bound file's own
banner said it must not be; GS-15 had to protect the directory from the very
agent whose job was to author it, deadlocking the greenfield happy path; and a
promotion step existed on one route and not the other, so which route a project
took decided whether the PRD/Spec quality bar applied at all. Writing to the
location ADR-0045 already names removes the distinction instead of guarding
against getting it wrong. There is no promotion move and nothing to clean up
afterwards.

- `design-input.md` — the provenance record: capture date, a "Private source"
  block (per chunk sha256, byte length, receive time, plus the intake data
  sha256) and the design question texts. It repeats neither the captured
  material nor the answers, which stay in the private intake store. Immutable;
  never hand-edit (mirrors `kickoff-design.md`'s source-evidence rule for the
  promoted flow's own `design-input.md`).
- `prd_<featureId>.md` — a first-draft PRD. Already carries valid
  `<!-- po-language: xx -->` and `<!-- technical-spec-sha256: ... -->`
  markers, one `Source:` line (the `design-input.md` path and sha256) and an
  empty "Sanitised input summary (agent-authored)" section; still needs
  product framing (What/Why/Scope/Non-goals/Risks/Alternatives/DoD) authored
  before binding.
- `spec.md` — a first-draft Spec with the same `Source:` line, needing EARS
  acceptance criteria (each user-facing one with its `Journeys:` and `Asserts:`
  clauses; the plan hand-off refuses a Spec without them, `PLR-HANDOFF-NO-JOURNEY`) and
  implementation detail authored before binding. Its plan is sliced vertical first: one thin
  end-to-end path for the most important journey before any horizontal layer.

Use the accepted criterion table header `| # | Criterion | Evidence |` and a
row such as `| AC-1 | WHEN the project is submitted, the system SHALL retain
its reviewed sources. | tests/submission.test.mjs |`. An `AC-01` identifier
has a leading zero and is not accepted by the criterion parser.

**These are drafts, not the finished design.** They are provenance plus
scaffolding, not the captured material — the agent is expected to author them
into a real PRD and Spec against the quality bar in `kickoff-design.md`
BEFORE binding. Handing them to the PO as-is and asking for approval is the
failure mode observed on 2026-08-27, and it is what the PO saw as "the files
are completely empty".

**Reading the material (PO decision 2026-10-18).** Generation also writes a
private authoring copy, `scratch/intake/<featureId>/material.md` (mode 0600:
verbatim material, questions, answers), but only when that path is
git-ignored; it is never digested, bound or promoted. Read it, then write the
sanitised summary into the PRD section — never names of private persons,
URLs, identifiers or raw quotes. Plan (summary and full) and apply report
`authoringCopy {path, status, code, requiredIgnoreRule}`, never content. On
`INTAKE-AUTHORING-COPY-NOT-IGNORED`, add `scratch/` to `.gitignore` and
re-run generate plan/apply: the tracked targets are a no-op and the replay
writes the copy. Any other `INTAKE-AUTHORING-COPY-*` code also means no copy
exists (the tracked package is unaffected); the private intake store is then
the only source.

`featureId` is `onboarding-<sha256(checkpoint.createdAt)[:12]>`
(`deriveIntakeFeatureId`), stable across regeneration so the package never
accumulates orphaned `prd_<old-id>.md` files as later captures/answers
change the checkpoint.

Both `prd_<featureId>.md` and `spec.md` are meant to be hand-authored and
reviewed before binding — this is the design's own intended review step, and
the guard (`hooks/guard-lifecycle-ready.mjs`, NVA-BL-INTAKEBIND-1) grants a
narrowly-scoped Edit/Write admission for exactly these two paths while the
session is observed at `bootstrap-binding-required`. `design-input.md` is
deliberately never admitted there — it stays immutable.

In a shared `human_approval: signature` policy, do all authoring and internal
review first. Present the completed PRD and Spec together, explain that their
exact bytes are being approved for the design-to-implementation transition,
and request the one returned `sign-intent` command. That proof is the PO's
acknowledgement of those exact bytes and becomes the receipt consumed for plan
approval. Nothing is added to the PRD afterwards, and the
`po-plan-acknowledged` line is not needed for a signed approval: there is no
chat `approved`, manual marker edit, or second PO terminal command after the
signature. A changed PRD or Spec invalidates the proof and returns
the package to this same completed-design-before-signing boundary. Chat policy
uses its policy-selected acknowledgement instead; it must likewise never ask
the PO to edit a marker manually.

`specs/<featureId>/` is not gitignored and its content is used downstream by
other tooling (backlog:
`2026-08-21-kickoff-untracked-files-missing-from-commits.md`) — stage and
commit it the same way `kickoff-design.md` already requires for `kickoff
apply`'s own written targets: an onboarding step reporting `applied`/design
package ready is not actually done while its targets sit untracked.

## Handoff: `bootstrap-bind-apply` IS the kickoff-promotion transaction

`bootstrap-bind-apply` is not a separate binding mechanism. `lib/onboarding-
continuity.mjs`'s `planOnboardingBootstrapBind`/`applyOnboardingBootstrapBind`
call the exact same `buildKickoffPromotionPlan`/`applyOnboardingKickoffPromotion`
functions `kickoff promote plan`/`kickoff promote apply` use, with
`coordinatorSourced: true` — `resolveBootstrapBindInputs()` derives
`--profile`, the feature id, and the plan/PRD/Spec/design-input paths
directly from the already-durable intake checkpoint, so no separate operand
entry is needed. The result binds `docs/state.md` (or the configured
handover) plus the promoted `specs/<promoted-directory>/{prd_<short-topic>.md,
spec.md, design-input.md}` package, identically to a `kickoff promote apply`
result.

From the moment `bootstrap-bind-apply` reports `applied`, the project is on
the exact same rails `kickoff-design.md` documents for an already-promoted
package: the bound PRD/Spec is never edited merely to add richer
documentation; a material change follows the ordinary reviewed
planning/rebind path, not a document cleanup.

## Known gap this file does not fix

The private intake checkpoint's `transactionState` is never itself exposed
as a public `v4Inspection` status (design SSa.4's table); this reference
infers the mapping in the table above from the coordinator's own routing
logic (`project-onboarding-v3.mjs`, the `continuity.status === "absent-
pristine"` branch) as of commit `10e1b6a0`, not from a status field a session
can read directly. If that routing logic changes, this table needs updating
alongside it — nothing mechanically keeps the two in sync today.
