<!--
═══════════════════════════════════════════════════════════════════════════
TEMPLATE: Spec (rigor level 1 / 2) — Agent-Pipeline v0.1.0-draft · Sprint 0 Phase 3 · 2026-07-03
Source of truth: docs/operating-model.md, *The lifecycle* (SDLC, readiness check),
ADR-0004 (rigor levels + EARS), Rensin design-doc structure
(Problem / Technical Plan / Alternatives / Detailed Implementation),
EARS patterns, OpenSpec delta pattern.
Language: English (spec is loaded by Goldfish/Critic at runtime → agent-facing,
ADR-0011 primary-reader rule; the PO reviews at the gate).
Do not drift language mid-document: once authoring begins in English, every
section stays in English through to submission — a mid-document switch is
undetected until it forces expensive repair; verify the whole document is
still English before submitting/promoting it.

USAGE
1. Rigor level 0 tasks get NO spec file — issue/short briefing only (goal,
   forbidden, stop conditions; verify + evidence stay mandatory). Do not use
   this template for level 0.
2. Level 1 (delta, spec-first): use PART B (delta spec). Short forms allowed
   where marked. The spec may age after merge.
3. Level 2 (spec-anchored): use PART A (full spec). The spec lives in the repo
   and MUST be updated BEFORE merge on any deviation (anti-drift).
4. Replace every {{PLACEHOLDER}}, delete this comment block, delete the unused PART.
5. File location: {{SPEC_PATH e.g. "specs/{{TASK_ID}}-{{slug}}/spec.md"}} — level-1
   delta specs are archived after merge (OpenSpec pattern); level-2 specs stay.

HARD RULES (checkable)
- Alternatives section is MANDATORY from level 1 (level 1 may use the short form:
  1–3 bullets "considered and rejected"). Why: replaces team memory, prevents
  future sessions from re-excavating rejected ideas (Rensin A7).
  Check: readiness check + Critic reject specs without it.
- Every acceptance criterion MUST be EARS-formed and binary-checkable.
  Why: EARS makes each criterion 1:1 a test case — the bridge spec → tests →
  Critic (ADR-0004). Check: each criterion maps to at least one verify/test.
- Every user-facing acceptance criterion MUST name the journeys and state
  transitions that prove it and the actual effect asserted (§5, "Journeys and
  state transitions"). Why: a criterion examined only as a unit lets a whole
  journey break unseen (G20-27). Check: readiness check refuses a Spec without
  them (PLR-HANDOFF-NO-JOURNEY); the Critic reports a missing journey.
- Detailed Implementation MUST enumerate EVERY file to be changed/created, each
  with a rationale. Why: the critical anti-derailing instrument (Rensin K4/§5);
  it is simultaneously the Goldfish task interface. Check: Critic compares the
  diff's file list against this enumeration; unlisted files = finding.
- No-code rule: this document contains prose, diagrams, and criteria — no
  implementation code. Interfaces/signatures are allowed where they ARE the contract.
- Optional mechanical traceability: when a criterion can be reduced to file
  presence or exact literal presence, place a closed JSON map beside this Spec
  as `<spec-basename>.requirements.json`. The map is opt-in; its absence does
  not change existing packages. It uses only `path-exists` and
  `file-contains-literal` predicates. It never contains commands, regular
  expressions, subjective prose, or inferred requirements. The Critic dispatch
  preflight reads the map and target files from the exact candidate tree and
  refuses a named absent criterion before dispatch.
═══════════════════════════════════════════════════════════════════════════
-->

# Spec {{TASK_ID}}: {{TITLE}}

| Field | Value |
|---|---|
| Rigor level | {{1 or 2}} (rigor triage by Elephant) |
| Risk class | {{low or medium or high}} (`harness/review-protocol.md` §2.1, *Trigger decision table*; when in doubt: higher) |
| Status | {{draft / readiness-passed / implemented / superseded}} |
| Date | {{YYYY-MM-DD}} |
| Readiness check | {{result + date — MANDATORY for level 2, any architecture/guardrail/core-contract change, OR risk class high; optional at Elephant judgment otherwise (recommended for multi-file waves) — `docs/operating-model.md`, *The lifecycle* (step 3)}} |
| Related | {{ISSUE_OR_BACKLOG_REF}} · {{ADR_REFS_IF_ANY}} |

## Critical zones

<!-- OPTIONAL: delete this section when the change has no critical zone. One bullet per critical security or architecture zone: a repository-relative path glob in backticks, a dash, and a one-line reason. Example bullet (remove the comment markers to declare it):
- `plugins/pipeline-core/hooks/**` — the guard hooks decide every admission
-->
Only a zone declared here, in the Spec that the plan approval signs, selects the high-risk Critic (Opus); a trigger, a guardrail touch or a risk class alone never does.

---

## PART A — Full spec (level 2; also usable for large level-1 features)

### 1. The Problem

{{3–5 SENTENCES plain language: what is broken or missing, for whom, and why it
matters now. No solution language here.}}

### 2. Technical Plan

{{Jargon-light prose describing the intended solution shape: components involved,
data flow, integration points. One diagram (mermaid/ASCII) where it clarifies.
This is the "how" at architecture altitude — file-level detail belongs in §4.}}

**Slice order (vertical first).** {{Name the first slice as ONE thin end-to-end path a
user can walk (input → domain → persistence → visible result) for the most important
journey in §5, with every layer only as deep as that journey needs. Later slices widen
it journey by journey. Do not plan horizontal layers first (all models, then all
services, then all screens): nothing is runnable or reviewable until the last layer
lands, and a wrong assumption surfaces only at the end. Name each slice with the
criteria (AC-n) it makes walkable.}}

### 2a. Stateful guard/control pre-readiness checklist (conditional, mandatory)

{{Complete this section before the first independent readiness dispatch WHEN the
design adds or changes a stateful guard/control: durable control state,
authority/replay semantics, recovery, or a mutation/enforcement boundary. State
the following explicitly; "handled by the implementation" is not an answer.}}

- Authority issuer and replay rule.
- Durable storage and atomicity boundary.
- Complete resource/phase crash-state matrix.
- Exact mutation point and kernel/controller enforcement point.
- Bootstrap and self-update transition.
- Binary candidate/evidence binding.
- Exact pre- and post-mutation bytes.
- Sole recovery authority.
- Self-reference audit (what mutable material cannot authenticate itself).

{{This is a documentation/readiness contract only: it does not claim a new
runtime enforcement mechanism and it is additive to, never a replacement for,
the EL-07 independent readiness check. Delete this section only when the
conditional trigger does not apply.}}

### 3. Alternatives (mandatory from level 1)

{{Everything considered and rejected, with the reason. These entries are
guardrails against future hallucinations and repeat debates.}}

| Alternative | Rejected because |
|---|---|
| {{ALTERNATIVE_1}} | {{REASON}} |
| {{ALTERNATIVE_2}} | {{REASON}} |

### 3a. Accepted risks and assumptions (when the PRD accepts any)

{{One row per risk or assumption the PRD accepts (its "Risks & mitigation" and
"Assumptions" blocks), so a risk reaches a test or a stated residual instead of
staying prose. The `trace` cell is exactly one of: a test path, `command:<id>`,
`residual: backlog/items/<item>.md`, or `not-applicable: <reason>`. A row whose
`trace` names nothing is reported as "without behaviour" (the readiness question,
the close readback row and the Critic inspection hint); it is never a refusal, a
gate or a stored status. A risk that becomes an acceptance criterion points to its
`AC-n` in `statement` instead of restating it. Delete this section when the PRD
accepts no risk.}}

| id | source | statement | trace |
|---|---|---|---|
| R-1 | {{PRD section}} | {{the accepted risk or assumption, one sentence}} | {{trace}} |

### 4. Detailed Implementation (every file + rationale)

{{Enumerate EACH file to be created/changed/deleted. This list is the contract:
the implementing Goldfish touches exactly these files; deviations must be
reported, never silently built in (`docs/operating-model.md`, *The lifecycle* — step 5, Dispatch; `roles/goldfish.md` GF-01 report format, item 5).}}

| # | File (repo-relative) | Change | Rationale |
|---|---|---|---|
| 1 | {{path/to/file}} | {{create / modify / delete}} | {{why this file, what moves here}} |
| 2 | {{path/to/file}} | {{...}} | {{...}} |

### 5. Acceptance Criteria (EARS)

{{Each criterion in EARS syntax — binary, testable, traceable. Patterns
(Mavin): Ubiquitous "THE SYSTEM SHALL …" · Event-driven "WHEN …
THE SYSTEM SHALL …" · State-driven "WHILE … THE SYSTEM SHALL …" · Optional
feature "WHERE … THE SYSTEM SHALL …" · Unwanted behaviour "IF … THEN THE
SYSTEM SHALL …".}}

- AC-1: WHEN {{trigger/event}}, THE SYSTEM SHALL {{observable behaviour}}. Journeys: {{every entry path; reload in the middle of the transition; a second action after an error; concurrent import; every dynamic text context}}. Asserts: {{the actual effect, e.g. the stored state}}.
- AC-2: IF {{failure condition}}, THEN THE SYSTEM SHALL {{safe behaviour}}. [not user-facing: {{reason no user sees it}}]
- AC-3: {{...}}

#### Journeys and state transitions (user-facing criteria)

A criterion a user can reach is examined as a whole journey, not only as a unit
(Codex greenfield P0: green tests missed stored-HTML execution, play without a
timer, an overwrite after an import with the same revision and the loss of the
rescue candidate). Every user-facing criterion therefore carries two clauses in
its own text (a table cell, or an indented continuation line of a bullet):

- `Journeys:` the journeys and state transitions that prove it: every entry
  path to the transition; a reload in the middle of a transition; a second
  action after an error; a concurrent import; every dynamic text context (each
  place stored text is rendered or executed). List the ones that apply.
- `Asserts:` the actual effect checked (the stored state, the produced output,
  the refused write), never only that "text changed".

A criterion that deletes, replaces, imports or migrates stored data also names,
in its `Journeys:`, two standard cases (Codex greenfield, candidate 27: a valid
but empty import replaced every stored record): recoverability (how the previous
state is restored after the operation, or why it need not be) and unintended
valid input (an empty, partial or older-revision input that passes validation
must not silently wipe or downgrade what is stored).

`[user-facing]` forces the duty on a criterion the vocabulary check would miss
(it recognises English wording only); `[not user-facing: <reason>]` exempts a
criterion no user sees, and a tag without a reason exempts nothing. A Spec whose
user-facing criterion names no journey is not ready: the plan hand-off refuses it
with `PLR-HANDOFF-NO-JOURNEY` and this repair, the Critic reports the missing
journey as a finding, and the close readback lists each criterion as covered or
not covered.

#### User guide for a non-technical audience (optional)

When the PRD names the closed marker `Audience: non-technical (<language>)`, one
acceptance criterion carries the closed marker `[user-guide: <language>]` (the
same language) and requires a plain-language user guide in that language: what
the app does, how to start it, the daily tasks step by step, and what to do when
something goes wrong. It is a user-facing criterion, so it carries a `Journeys:`
clause like any other. The readiness review names a missing one as advice and
never blocks on it; the close lists it as an open item. An unfilled template
declares nothing, so the example stays in a comment:

<!-- Example (German audience):
- AC-n: WHEN a family member opens the guide, THE SYSTEM SHALL provide a plain-language user guide in German [user-guide: German]. Journeys: first start; a task step by step; a second action after an error. Asserts: the guide file exists and names each daily task and what to do when something goes wrong.
-->

#### Optional mechanical requirement map

Use this only for criteria whose minimum artifact presence is meaningful. Keep
functional tests for behavior; literal presence does not prove correctness.
The adjacent `{{SPEC_BASENAME}}.requirements.json` file has exactly this shape:

```json
{
  "schema": "pipeline.requirement-traceability.v1",
  "specPath": "{{THIS_SPEC_REPO_RELATIVE_PATH}}",
  "specSha256": "{{SHA256_OF_EXACT_CANDIDATE_SPEC_BYTES}}",
  "criteria": [
    { "id": "AC-KEYBOARD", "predicate": "file-contains-literal", "path": "src/game.js", "literal": "keydown" },
    { "id": "AC-ASSET", "predicate": "path-exists", "path": "public/game.svg" }
  ]
}
```

`specSha256` must be regenerated whenever this Spec changes; stale maps are
rejected before review. Criterion ids are unique uppercase hyphenated names. Paths are normalized
repository-relative paths. The closed predicate-specific keys, bounded map,
criterion, literal and source sizes, and regular-file-only reads are enforced
before Critic dispatch. Do not list subjective criteria here; they remain in
the Spec and its behavioral/manual acceptance path.

### 6. Definition of Done

- All acceptance criteria above have green, machine-run checks: each AC maps to
  a test or a named step of `{{VERIFY_COMMAND}}` (single verify script).
- Evidence artifact is mandatory: script-written verify output + command +
  exit code (never model-written prose — `docs/operating-model.md`, *Evidence, review and recovery*, P4).
- Critic trigger per `harness/review-protocol.md` §2.1, *Trigger decision table*; for level 2 the Critic is
  mandatory. Architecture/guardrail/security diffs additionally require the
  higher-capability review tier with the selected runner's usable native
  isolation. `claude -p --bare` remains a Claude runner adapter, not a global
  critical-review mechanism. If that isolation is technically unavailable or
  unusable in the current host setup, use the standing PO-authorized functional
  equivalent: **one** fresh independently briefed Critic subagent with no
  chat/history or implementer reasoning, refs-only bounded input, strict
  read-only/no-write/no-subdelegation instruction, fixed candidate commit and
  diff, higher-capability route, JSON-schema-shaped verdict, and the literal
  assurance `functional-equivalent-read-only; OS isolation not asserted`. This
  is a standing authorization, not a per-candidate waiver: it preserves every
  T1 trigger, higher-capability escalation, evidence, independence, and
  finding-disposition requirement. The contractual read-only equivalent never
  claims OS isolation or effective provider model identity; if even it cannot
  be provided, stop at a PO course gate (canonical trigger wording:
  `harness/review-protocol.md` §2.1, *Trigger decision table* — the German text is authoritative).
- Level 2 only: spec updated BEFORE merge on any implementation deviation.
- **Documentation reconciliation, before the feature or sprint closes and before
  any push is prepared:** run
  `node harness/scripts/check-doc-reconciliation.mjs --base <base> --candidate <tip>`
  over the range being closed, and resolve every finding by amending the ADR or
  by recording it as checked in `docs/doc-reconciliation.md`. Both arguments are
  required and the tool names the range it measured — a reconciliation claim that
  does not say which range it covers is not a claim. This step exists because the
  session that closes a feature is usually not the session that opened it, so an
  intention recorded in the handover does not survive to the point where it
  matters; the record is bound to the candidate commit instead. It cannot verify
  that anyone looked carefully, only that nobody skipped the question.
- Canonical DoD checklist: `harness/definition-of-done.md` §2 (copy the block,
  strike items per the rigor matrix §4 there).

---

## PART B — Delta spec (level 1, OpenSpec pattern)

{{Describe ONLY the change, not the system. Keep §§1–3 from PART A in short form
(Problem: 3–5 sentences; Plan: one paragraph; Alternatives: 1–3 bullets
"considered and rejected"). Then replace §4/§5 with the delta sections below.
After merge, archive the delta spec (it may age; it is not maintained).}}

### ADDED Requirements

- AR-1: WHEN {{...}}, THE SYSTEM SHALL {{...}}.

### MODIFIED Requirements

- MR-1: {{previous behaviour}} → WHEN {{...}}, THE SYSTEM SHALL {{new behaviour}}.

### REMOVED Requirements

- RR-1: {{removed behaviour + why removal is safe}}.

### Optional mechanical requirement map

Use the same adjacent closed JSON map described in PART A §5 when an ADDED or
MODIFIED requirement has a useful `path-exists` or `file-contains-literal`
minimum-presence check. Omit it when no criterion fits that vocabulary.

### Files touched (every file + rationale — same contract as PART A §4)

| # | File (repo-relative) | Change | Rationale |
|---|---|---|---|
| 1 | {{path/to/file}} | {{...}} | {{...}} |

### Definition of Done

{{Same rules as PART A §6: EARS criteria → checks, verify + evidence mandatory,
Critic per §4.2 trigger matrix.}}
