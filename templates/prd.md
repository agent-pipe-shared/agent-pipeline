<!-- po-language: de -->
<!--
PROMPT/DOC TEMPLATE: PRD — Product Review Document (PO gate) — Agent-Pipeline
PO-facing language: a hosted project has no `harness/` and uses the language
recorded at onboarding. In the Pipeline's own source checkout, run
`node harness/scripts/check-po-gate-authority.mjs` and use
the repository-scoped language it validates from the canonical primary checkout's
narrow source/runtime projection and common mode-0600 receipt. Branch-local profile
bytes are not authority. If it reports `en`, replace the marker above accordingly.
Never infer a default, copy another worktree's profile, or author through a failure.
The active feature directory contains exactly one physical `prd_*.md`, equal to
`.claude/pipeline-state.json.activeFeature.planPath`; specs/design/SDPs are never PRDs.
Source of truth: docs/operating-model.md, *The lifecycle* (Step 3b) / *Rigor, risk and gates* / roles/elephant.md EL-19.
Purpose: the PO release gate. Written by the Elephant AFTER the solution is designed
and the spec passed readiness, BEFORE the first implementation dispatch. Mandatory at
rigor >=1 OR risk class high; a true stage-0 fast-path (roles/elephant.md, *EL-01*) is exempt.
Keep it to ~1 page. It carries product RATIONALE, not acceptance criteria — those live
agent-facing/English in spec.md, which this PRD references (no duplication).
Location: specs/<task>/prd_<topic>.md
Release mechanic: EL-17a — numbered inline chat summary + this file reference + readable
delivery to the PO's device/render (a repo path alone is NOT delivery). A readable PRD
whose Status the PO marks `freigegeben` is the single authority for exactly one first
implementation dispatch; do not request a second implementation approval. Merge, push,
and release remain their distinct approval gates.

PO language guidance (binding for every future PRD):
- The target reader is the PO, not the agent — plain language, short sentences, in the
  configured runtime human-facing language.
- Every block answers three questions: What problem? What are we changing? What do you
  get out of it?
- Rule IDs, file paths, jargon stay OUT of the main text — only in compact, italicized
  technical lines at the end of a block or in an appendix; the Goldfish briefings carry
  the technical detail later anyway.
- For feedback-/review-driven PRDs: don't skip the "Coverage Matrix" section.
- Decision points are numbered at the end, kept separate from plain FYI items.
- **Do not drift the human-facing language mid-document.** Once authoring
  begins in the language named by the `po-language` marker above, every
  section stays in that same language through to submission — never start in
  one language and switch to another partway through. An undetected drift
  forces expensive repair later; verify the whole document is still in the
  declared language before submitting/promoting it.

Architecture block (agent-facing; the PO text above stays plain language). Cut rule and
size facts, judgements and not measurements: calibrate them on the project's own numbers
(measure the percentiles of its hand-written source at adoption; a ceiling belongs at or
above the 95th percentile and never above one read page; after each release compare the
dispatches that touched large files with those that did not). A module is one
responsibility along a domain seam, a part that two people could build without talking to
each other, with a small published interface that other modules use while its internals
stay private; justify a cut by that separability, never by a size target. An agent reads
the index and then only the touched module and the interfaces of its allowed
dependencies; the cap is 64 modules per design and 20 to 40 is comfortable. A feature
that crosses modules is cut into one dispatch per touched module, provider before
consumer, modules at the same depth in parallel, an integration check last. One read page
is about 64 KiB or 2,000 lines; a hand-written source file over the project's line bound
(default 1000 lines, test files excepted) is a finding of the check, and bytes and context
cost are reported and never block. Full text: the design-course reference of the
pipeline-start skill, step 4.
-->

# PRD — <Feature/Topic>

> Product Review Document (PO gate). Produced after the solution design, before
> implementation. Status: `entwurf` until the PO marks it `freigegeben`; that marker
> authorizes the first implementation dispatch exactly once. Acceptance criteria: see
> `spec.md` (agent-facing). Task: `<task-id>` · Rigor <0/1/2> / Class <low/medium/high>.

## What
<One paragraph: what is being built/changed — in product terms, not code. Each point
follows Problem → Change → Benefit; rule IDs/paths/jargon stay out — if unavoidable,
add them as a compact italicized technical line at the end of the paragraph instead of
in the running text.>

## Why
<Problem/benefit/trigger; how success is measured.>

## Scope
<What's in — the concrete change, ideally as a short list of affected artifacts
(file paths are fine here as list items, not in the surrounding prose).>

## Non-goals
<What is deliberately NOT done (boundary against scope creep).>

## User documentation (optional)
<Only when this change has readers outside the team (end users, or the operators of a
project that uses it): name that audience and the document(s) that will tell them what
changed and how to use it (a path or a README section), or say in one line that none
is needed. The readiness review asks about a missing section once and never blocks on
it; the close offers one reader review of the named documents (ADR-0105).

When the readers are non-technical, add the closed marker `Audience: non-technical (<language>)` on a line of its own,
for example `Audience: non-technical (German)`: the Spec then needs a `[user-guide: <language>]` criterion for a
plain-language guide in that language, and the readiness review and the close name a missing one (advice, never a block).>

## Risks & mitigation
<The 2–4 most important risks, each with a countermeasure.>

## Assumptions
<What this plan takes for granted and what happens if it turns out wrong; one line each.
A risk or assumption the PRD accepts gets one row in the Spec's risk table, so it ends
in a test or a stated residual, not only in this text. Compact italicized technical
line: *Spec table `| id | source | statement | trace |` (spec.md, section 3a).*>

## Alternatives considered
<Considered & rejected, each with a one-sentence rationale (solo-memory element).>

## Coverage matrix (only for feedback-/review-driven PRDs)
<Include only if the PRD builds on feedback/review — otherwise remove this section
entirely. A "your input → where in the PRD" table makes completeness checkable by the
PO instead of trust-based.>

| Input | Where in the PRD |
|---|---|
| <Keyword/quote> | <Block/section> |

## DoD (release criteria)
<How the PO recognizes "done"; reference to spec.md acceptance criteria.>

## Decision points
<Numbered and explicit "what you need to decide" — kept separate from plain FYI items.
Per point: question + recommendation (+ alternative, if any).>

1. <Decision point 1 — question, recommendation.>

<!-- Optional, WITHOUT a gate: sdp_<topic>.md (Software Development Plan) — documented
     only, not a mandatory confirmation point (enterprise reservation). -->
