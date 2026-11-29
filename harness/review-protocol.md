# Review Protocol — Two-Stage Review

> Agent-Pipeline v0.1.0-draft · Sprint 0 Phase 3 · 2026-07-03

**Status:** Binding harness contract. Agent-facing, therefore English (ADR-0011). Operationalizes `docs/operating-model.md` — *Evidence, review and recovery* (review system and recovery; the escalation ladder in §4 below is this file's own), **ADR-0003** (isolation levels), **ADR-0005** (gate chain), **ADR-0014** (Critic contract), and **MP-07** (`policies/model-policy.md`). Precedence on contradiction: the decision register (`docs/state.md`) > ADRs > `docs/operating-model.md` > this file.

Governing principle: **deterministic before probabilistic.** Stage 1 is machine and blocking; Stage 2 is LLM judgment and produces findings for the Elephant's gate decision. Stage 2 never re-checks what Stage 1 enforces.

---

## 1. Stage 1 — deterministic gate chain (blocking)

**Rule:** The fixed chain **format → lint → typecheck → tests → build** runs through ONE verify engine and project command (`{{VERIFY_COMMAND}}` from the project calibration). Its bound run type selects the fixed baseline plus every registered area affected since the bound base; release, tag, marketplace and publication run the full registry (ADR-0081). Stop hook, goldfish delivery, Critic/local-candidate work, CI, and release all invoke that same engine and emit its selection evidence; an unknown path, missing base, or incomplete registration falls back to full execution.
Before Stage 2, this is the applicable Critic-boundary selection (or a validated targeted diagnostic with Full Verify explicitly pending), not an automatic claim that release-mode Full Verify has run. After the first substantive fresh Critic review and any correction/delta review, release-mode Full Verify runs on the reviewed candidate and binds the consumed Critic packet.
**Why:** Three diverging check engines are three truths (anti-pattern AP1); one engine makes "green" and its boundary-aware scope unambiguous (ADR-0005, ADR-0081).
**Check:** The evidence artifact names engine/command + commit state + selected scope + exit code; CI demonstrably invokes the same engine.

**Rule (evidence):** A delivery without a machine-written evidence artifact counts as NOT verified — regardless of what the report claims.
**Why:** "Reported done but not tested" is the documented main failure mode (P4).
**Check:** The artifact was written by the script itself (file/log); model-authored prose does not qualify.

**Rule (self-fix loop):** A closed-classified product failure may consume **one** automatic product retry. A matching second signature, any exhausted review/correction budget, and every unknown cause stop automatic work and create a course gate with a PO decision brief; no third automatic attempt exists. Hard harness leashes: `maxTurns` in the agent frontmatter; stop-hook cap of 8 consecutive blocks.
**Why:** A fresh context with a better briefing beats grinding on; the decision brief makes the alternative courses explicit instead of turning a repeated error into an invisible loop (`docs/operating-model.md` — *Evidence, review and recovery*; the ladder's rung 1 is §4 of this file).
**Check:** The stop condition is in every briefing; the completion report names attempts and failure state.

**Rule (gate honesty):** Every gate documents what it does NOT check. Gates are binary — sharp or deleted; warn-only only with an expiry date.
**Why:** False confidence in green gates is how unverified work slips through (anti-pattern AP7).
**Check:** The gate-honesty note travels with the evidence (DoD item A5, `harness/definition-of-done.md`); normative chain spec: `guardrails/quality-gates.md` (authored in parallel, Phase 3).

---

## 2. Stage 2 — Critic (judgment)

### 2.1 Trigger decision table

Inputs, fixed at triage and recorded in the task head: **rigor level** (0/1/2) · **risk class** (high/medium/low — normative definitions: `docs/operating-model.md` — *Rigor, risk and gates*; the project's `riskZones` from the calibration inform the classification) · **diff type:** does the diff touch **architecture / guardrails / security ("A/G/S")** — architecture principles, hooks, permissions, policies (also in this repo), secrets/auth, live-effective <PROJECT_B> changes? · OR is the diff **mechanical/deterministic** (lockfiles, generated artifacts, pure formatting with zero semantic delta)?

Evaluate all rows; the **strictest matching row wins** — a diff that superficially looks mechanical (T0) but ALSO matches a stricter row (T1–T4) is never exempted by T0. Row T1 additionally forces the isolation level:

| Row | Situation | Critic | Model / Effort | Isolation |
|---|---|---|---|---|
| **T0** | Mechanical/deterministic diff (lockfiles, generated artifacts, pure formatting, zero semantic delta) | none — auto-pass; evidence = the generating command + the `verify` gate output | — | — |
| **T1** | A/G/S diff — regardless of diff size and rigor level | MANDATORY | the review-tier model (Sonnet route); the higher-capability model ONLY for a genuinely critical architecture or security change — ONE batched Critic per larger batch, later reviews as delta-diff re-critics (MP-07). The normal Critic is Sonnet at effort high; the higher-capability Critic (`critic-high-risk`) only when the signed Spec declares a `## Critical zones` zone the diff touches (ADR-0024 addendum 2026-11-29) | fresh functional-equivalent read-only session Critic; runner-native isolation is an optional explicit escalation |
| **T2** | Risk class high | MANDATORY | the review-tier model; the higher-capability model only under MP-07's batched critical architecture/security rule (a zone of the signed Spec's `## Critical zones` that the diff touches), never for risk class alone | read-only subagent (Elephant may still choose runner-native isolation) |
| **T3** | Rigor 2, standard | MANDATORY | the review-tier model; no per-diff escalation — the higher-capability model only for a genuinely critical architecture or security change, ONE batched Critic per larger batch with delta-diff re-critics (MP-07). A finding ≥ major, a discovered A/G/S touch or a contested verdict (T6) is handled by a fresh review-tier re-review, never a per-diff higher-capability first pass. | read-only subagent |
| **T4** | Rigor 1 standard · risk class medium · rigor 0 WITH risk flag | MANDATORY, BLOCKING | the review-tier model — same rule as T3 (no per-diff higher-capability escalation; MP-07's batched rule only) | read-only subagent |
| **T5** | Rigor 0 + risk class low + no risk flag | none — verify + evidence suffice (fast path) | — | — |
| **T6** | Review-tier findings contested or contradictory | Elephant's option | a fresh review-tier second opinion (a higher-capability model only if the subject is genuinely critical architecture or security, batched per MP-07) | NEW fresh context — never a debate in the same context |

**Non-blocking option (risk class low only):** where T3 or T4 is triggered by rigor level rather than by risk class medium/high, and the diff's risk class is low (non-A/G/S), the critic run MAY proceed non-blocking — parallel to the next package's implementation dispatch — instead of gating it; ALL findings from that run are still dispositioned before the wave closes or before push. Risk class medium or high stays blocking; high + A/G/S additionally keeps T1's runner-native-isolation-or-functional-equivalent requirement unchanged (the higher-capability tier only under MP-07's batched critical architecture/security rule).

**Bundling default:** one bundled critic per delivery wave is the default; per-package critics run only when risk classes inside the wave differ from each other.

**Critic-decision logging (`pipeline.critic-skip-decision-logged`):** Evaluate the trigger matrix before opening a v3 dispatch record. Persist the closed trigger input (`rigorLevel`, `riskClass`, `riskFlag`, and the mechanical/architecture/guardrails/security diff flags) plus its deterministically evaluated `appliedRow`. Rows T0/T5 use `criticSkip`; rows T1-T4 use `criticRequired`. A required decision remains an explicit Verify finding until the coordinator replaces it with `criticEvidence` bound to the same task, candidate commit, repository-relative artifact path, and artifact digest. Exactly one of these three dispositions is allowed. A free-text reason never selects a row and cannot turn mandatory work into T5. Coverage and authorship checks independently derive conservative A/G/S signals from the record's actual commit paths and reject any under-declaration; T0 is admitted only when every changed path belongs to the bounded mechanical/generated/lockfile set. Pre-v3 records remain readable historical evidence but cannot bind a newly verified delivery. This is forward-looking without silently accepting a newly written legacy record (`plugins/pipeline-core/lib/critic-skip-decision.mjs`; `backlog/items/2026-08-29-critic-skip-not-an-explicit-logged-decision.md`).

Canonical trigger wording (word-identical in this file's §2.1, `roles/critic.md`, `plugins/pipeline-core/skills/critic-review/SKILL.md`, ADR-0003 and ADR-0014; `docs/operating-model.md` does not carry this wording — on any divergence the canonical wording wins over the table above):

> "Every architecture/guardrail/security diff gets the Critic in ONE fresh independently briefed, contractually read-only session subagent with a JSON-schema-shaped verdict and the literal assurance `functional-equivalent-read-only; OS isolation not asserted`, on the review-tier model (the Critic agent's own Sonnet route). The batch rule binds EVERY Critic, on whichever tier: ONE overall Critic per batch of slices (never one per slice or per diff), and every follow-up Critic of that batch is a re-critic restricted to the delta diff since the reviewed candidate. The higher-capability tier is used additionally only for a genuinely critical architecture or security change, as that one batched Critic. This session lane is the autonomous default. Selected-runner native isolation is an optional explicitly configured or requested escalation, not a prerequisite for the ordinary Critic and not a Pipeline PO gate. Rigor level 2 makes the Critic mandatory (default: the review-tier model); escalation to the higher-capability tier applies there only for a genuinely critical architecture or security change, reviewed once per batch."

**Why staggered:** The Critic is expensive and must not decay into ceremony — a documented discipline-erosion risk; A/G/S zones are exactly where a weaker checker has correlated blind spots. Evidence for the cascade/non-blocking relaxation: the last 3 canon critics after a passed readiness check + first-pass delivery returned PASS with 0 findings; real blockers occurred only on risky live-code changes in a governed project (two blockers, one fail-open major finding). Community evidence: Meta's risk-tiered gating held quality at relaxed gates (incident rate 1/50 baseline).
**Check:** The gate decision documents the applied row; merge requires a findings report for every mandatory trigger (§2.1).

### 2.2 Input construction — by the Critic itself

**Rule:** The Elephant hands over **paths/refs + metadata only**; the Critic constructs its own input. The dispatch contains exactly:

1. Spec/delta-spec path (or the issue brief for rigor 0),
2. Diff reference (`base..head`, worktree path, or PR ref) — the Critic runs `git diff` itself,
3. Guardrail paths to check against (`guardrails/` files, relevant calibration constraints),
4. Evidence artifact path(s),
5. Metadata: task id, rigor level, risk class, applied trigger row + "criticality → model" (MP-07) + batch scope (the slice ids and the single candidate range; a re-critic names its delta range as its only search surface), ruleset SHA.

**Never in the dispatch:** chat history, Elephant reasoning or summaries of the work, goldfish completion-report rationale, prior Critic verdicts (a fresh run must not anchor).
**Why:** Two residual contamination channels are structurally bounded: (a) the default session Critic explicitly discloses its non-OS-isolated limit, while runner-native isolation remains an explicit escalation; (b) Elephant framing → the Critic builds its input itself; the Elephant passes paths, never justifications.
**Check:** The dispatch text contains no prose about the solution; the Critic's bootstrap confirmation (`harness/session-bootstrap.md` §6.3); the trajectory section proves the Critic actually pulled diff/spec/evidence itself.

**Correction ranges containing retained prior results:** a prior verdict remains
forbidden input when it was committed between the review base and head. Before
dispatch, the Coordinator binds the exact base/head commits and trees, the
complete enumerated intervening commit list and parent relationships, and the
package's source paths. It also classifies each changed path in that package as
review source or a coordinator-only report artifact. Tests, documentation,
configuration and source-relevant machine evidence remain review source,
regardless of directory or extension.

An exclusion is admissible only for a positively identified coordinator-only
report: supply its exact repository path, its role (retained prior result,
finding-disposition record or project-state record), and the committed blob identity, SHA-256 and mode
of every version touched by the enumerated commits, including an explicit
absence at an addition/deletion boundary. The Coordinator establishes that the
artifact contains no source or operative contract before dispatch. These are
bare exclusion bindings, not readable evidence references: do not include the
report body, findings, verdict label, or a summary. Never exclude `evidence/`,
JSON, or another directory/file class wholesale, with exactly one exception: a
split review round, where a range too large for one Critic is cut into parts,
leaves the delivery records under `specs/<feature>/evidence/`, `backlog/items/`,
`backlog/evidence/` and `backlog/dispatch-specs/` out of the parts. A file there
with a script extension (`.mjs`, `.cjs`, `.js`, `.ts`, `.sh`, `.ps1`, `.py`)
stays review source, a file a review names as evidence stays readable input, and
a review that is not split keeps these paths. Mixed source/verdict content,
an unbound version, or an ambiguous role rejects the input preparation; neither
silently carve out source nor hand the mixed artifact to the fresh reviewer.

The role project-state record is admissible only for the file the project
calibration names as its handover/state file, a `pipeline-handover*.md` file
in the same directory, and the built-in convention set `docs/HISTORY.md` and
everything under `docs/state-archive/` (no calibration entry is needed or read
for the convention set). Any other markdown or text file whose basename starts
with `history` (case-insensitive) in the reviewed range, that is neither in this
set nor listed in `criticFindingRecordPaths`, is refused by the dispatch
preflight before any packet is reserved (CDP-HISTORY-IN-RANGE); its repair is to
list the path in `criticFindingRecordPaths` of `project/pipeline.json` and its
byte-equal mirror `.claude/pipeline.json`. When the caller passes no bindings
file, the preflight derives the bindings itself (the same derivation as the
derive command), judges them exactly as a given file, and reports them in its
result; a given file is still compared with the derivation and refused
(CDP-CORRECTION-INPUT-STALE) on mismatch. It is an exclusion binding only: the Critic verifies the
blob SHA-256 and mode without emitting bytes and never reads it, and the
forbidden-material rule for handover, state and history is not relaxed. The
Coordinator derives the bindings with `plugins/pipeline-core/scripts/critic-correction-input-bindings.mjs derive --root --base --head --out`
(schema `pipeline.critic-correction-input-bindings.v1`) and the Critic verifies
them; the command refuses a mixed path (CCI-MIXED), except that a source file
moved into the project-state record counts as a reviewed deletion plus an
excluded addition, and an unknown role, a
refused path or missing bindings for such paths still stops the review.

The role finding-disposition record is admissible only for the files the project
calibration names, positively and in the committed list `criticFindingRecordPaths`
(`project/pipeline.json`): each entry is one exact repository-relative file path or
a directory prefix ending in `/`, no globs, at most 64 entries. The project lists
only files that quote or dispose earlier Critic findings and carry no source and no
operative contract; a file never declares itself (no marker in the file counts), and
a malformed list is refused (CCI-FINDING-RECORDS), never ignored. The role is an
exclusion binding only, exactly like the project-state record: the Critic verifies
the blob SHA-256 and mode without emitting bytes and never reads the file.

The Critic verifies the commit enumeration and complete path partition using
metadata-only Git observations before requesting any patch body. Include
per-commit changes as well as the endpoint comparison so an intermediate edit
cannot disappear from the accounting. Check the bound blob digests without
emitting excluded bytes. Then reconstruct the actual source diff from those
Git objects, with external diff/text conversion disabled and exact literal
source pathspecs. Preserve additions, deletions, both old and new rename paths,
binary changes and mode changes; a list of files that exist only at head or a
Coordinator-written replacement patch is insufficient. Any unexplained changed
path or incomplete binding stops substantive review under the reference-only
boundary. Do not run an unrestricted patch-producing `git diff` or `git show`
that would expose an excluded report; unchanged direct contracts remain context
only under the existing correction-review rule.

This is a methodological input boundary, not an OS or tool-enforced filter.
If the selected transport cannot present this bounded input without supplying
prior-result bytes, stop rather than claiming filtering or widening the review.
Prior-result reconciliation, receipt lineage and finding dispositions remain
Coordinator-side. The exclusions do not alter PASS criteria, review budgets,
coverage obligations, or the exact consecutive correction range.

### 2.3 Isolation levels

| Level | Mechanics | When |
|---|---|---|
| **Standard** | read-only subagent: tools Read/Grep/Glob + narrowly scoped Bash for `git diff`/`git log`; NO `memory`, NO write tools | all mandatory triggers; T1 uses the assurance below (higher-capability tier only under MP-07's batched critical architecture/security rule) |
| **Runner-native** | the selected runner's strongest usable native isolation. For Claude this is the `claude -p --bare` adapter with a JSON-schema verdict; it skips auto-discovery and requires its own explicit context/auth wiring. Other runners use their own equivalent native mechanism, never a silent Claude substitution. | optional explicit escalation |
| **Functional equivalent** | **one** fresh independently briefed Critic subagent: no chat/history or implementer reasoning; refs-only bounded input; strict read-only/no-write/no-subdelegation instruction; fixed candidate commit and diff; route per MP-07 (review tier; higher-capability only for the one batched critical architecture/security Critic); JSON-schema-shaped verdict; literal assurance `functional-equivalent-read-only; OS isolation not asserted`. It never asserts OS isolation or effective model identity. | autonomous default session lane |

**Codex native-host functional-equivalent lane:** Codex maintainer/self-application
reviews may use the
`criticNormal` host duty and `plugins/pipeline-core/scripts/codex-critic-host.mjs`.
The deterministic harness prepares a no-remote checkout and hash-bound packet;
the Elephant performs **one** native fresh-context, independently briefed
contractual read-only dispatch with no subdelegation; the finalizer checks
the captured result, evidence-bound liveness, source-qualified references, and
content fingerprints for the candidate plus mandatory `private` and `shared`
observers. Coordinator artifacts live below a private symlink-safe control
directory; each dispatch is single-use. Public receipts contain only closed
citations and hashes, and both PASS and FAIL emit a disposition receipt through
a crash-recoverable exclusive publication transaction. Its
receipt MUST say `functional-equivalent-read-only; OS isolation not asserted`
for T1. This is an optional explicitly selected Codex host route; it creates no OS-isolation,
effective-model-identity, or conformance claim (ADR-0035).
The v0.3 harness requires an explicit clean full Shared ruleset checkout that
is separate from the candidate source, at the same commit, and byte-matched to
the executing harness/routing/schema set. It does not infer authority from an
installed plugin cache. Review-checkout cleanup happens only after durable
receipt publication and is not review evidence.

**Phase 2.6 review economy:** the initial architecture/security review is
`full`. Every later correction review is limited to the exact immediately
previous reviewed commit through the new candidate, its fixes and direct
regressions; unchanged direct contracts are context, not reopened review
targets. The Coordinator binds base/head/tree, changed paths and the complete
source/receipt lineage required by QG-13. A transport's `delta` mode additionally
requires its hash-bound path-to-invariant map and unambiguous impact proof.
If those proofs are missing, do not dispatch an invented narrow mode or fall
back to a whole-artifact hunt. A transport that admits exact ranges with
`reviewMode: "full"` may fully examine that correction range; the mode label
does not widen the range. In the native API use `reviewBase`, not a repeated
`reviewScope: { kind: "current-artifacts", ... }`, for these follow-ups.
QG-13 retains one initial round plus one re-review by default, and permits
further correction-only reviews only for an explicit actual-PASS delivery
criterion within existing execution/cost/course budgets. Self-verification
never becomes a Critic PASS. Prior results and finding dispositions stay in
the Coordinator's control record, not the fresh Critic's input.

**Progress and recovery:** elapsed time and liveness prose are not progress.
The host records a monotonic vector over bound tree changes, verified output,
trace, completed tests and delivered-result bytes. The stagnation interval may
expire only while no component advances; the maximum elapsed time remains a
separate resource cap. A verified sandbox/process-isolation failure immediately
closes that optional origin lane: there is no same-lane retry. The Coordinator
uses the default functional-equivalent lane exactly as specified above — one fresh,
independently briefed Critic with `mayDelegate=false`, frozen input/authority
bindings, fixed candidate commit/diff, and no state/authority write access. A
failure is reported as a typed runtime problem and does not create a Pipeline
PO gate. The assurance is
`functional-equivalent-read-only; OS isolation not asserted`.

Accepted trade-off (ADR-0003): a standard Critic can see runner-injected
context; strong native isolation is runner-specific, and the functional
equivalent makes its non-OS-isolated limit explicit. Claude headless runs
record `total_cost_usd` from `--output-format json` in the telemetry line where
that runtime exposes it (MP-20 convention). **Disclosure + snapshot-ban:** the
standard-stage report names the auto-injected context observed (CLAUDE.md,
git-status snapshot, memory); that injected git status/commit log is NEVER used
as a freshness reference — diff range and commit state come exclusively from
the dispatch (§2.2), confirmed via the Critic's own `git` commands.
**Check:** A runner-native lane with write capability is a failed bootstrap and
aborts. In the functional-equivalent lane, host-exposed write tools are a
mandatory residual-risk disclosure, not an automatic abort: the Critic invokes
no write tool, mutating command, or delegation and records the literal
functional-equivalent assurance.

### 2.4 Findings format (the Critic → Elephant transfer format)

Per finding — all four fields mandatory:

- **Gap** — what is missing or deviates vs. spec/guardrail,
- **Risk** — consequence + severity `blocker` / `major` / `minor`,
- **Evidence** — `file:line` or a concrete diff/artifact reference; claims without citation are inadmissible,
- **Spec ref** — the EARS criterion or guardrail rule concerned.

Mandatory report sections:

- **"Deliberately not flagged"** (canonical rubric name for the read-only Critic): aspects explicitly checked and found ok — distinguishes "checked, ok" from "not looked at". ("Deliberately NOT changed" remains the rubric of writing roles.)
- **Trajectory check:** were the claimed checks actually executed per evidence — command matches `{{VERIFY_COMMAND}}`, commit state matches the reviewed diff, exit code consistent? Verdict mandatory.
- **No overall score.** Binary pass/fail only where the Elephant explicitly requests a verdict — every T1 runner-native or functional-equivalent schema-shaped verdict requests one.

### 2.5 Anti-overreporting

**Rule:** Search harshly, report honestly. "No findings" is a valid and welcome result; every finding must pass the evidence bar. Skip rule: nothing that CI/`verify` already enforces; no style critique without spec/guardrail reference; no score theater.
**Why:** "A reviewer prompted to find gaps will usually report some, even when the work is sound" (documented failure mode, ADR-0014). ~30 % valuable findings is a good yield — a padded 100 % is noise.
**Check:** The Elephant rejects rule-violating findings (§3); the "Deliberately not flagged" rubric makes omissions auditable, so anti-overreporting cannot silently flip into under-reporting.

**Prompt framing:** Hunt-style reviews (bug/security hunts) are dispatched with unproven **negative-thesis priming** ("this code very likely contains many defects …") combined with the evidence gate — the two-phase pattern "search harshly, report honestly" (§2.5 above). The canonical prompt wording lives in `templates/prompts/critic-review.md`.

---

## 2.6 Shadow metrics and check ownership

P3A records a `pipeline.sdlc-efficiency-metrics.v1` shadow record for each
gate/cycle when data is exposed. It binds the exact candidate and
tool/runner/schema versions, and records durations, exposed usage, findings,
change scope, gate disposition, remote recovery and rollback evidence.
Unavailable measurements are `unknown`, never zero. These records are
observational: they never pass, fail, skip, reopen, or otherwise alter a gate.

Every mandatory check in the caller-held authoritative inventory is assigned exactly one owner: `deterministic-verify`,
`semantic-critic`, `trajectory-critic`, or `human-risk`. The ownership map
binds an error class and assertion fingerprint. Equal fingerprints are reported
as exact overlaps with evidence; reporting an overlap removes no assertion,
owner, or gate. The map's own mandatory-ID claim must reconcile exactly to that
independent inventory; missing, duplicated, or ambiguous ownership fails the
map's reporting validation rather than silently choosing a replacement control.

## 3. Verdict processing by the Elephant (gate decision)

**Rule (validate first):** Findings that violate the skip rule or lack evidence are rejected with a short note — no debate.
**Rule (disposition):** EVERY blocker/major finding receives exactly one disposition: **fix** (rework dispatch) · **reject with recorded justification** · **escalate to the PO**. Minor findings: fix now, file as backlog item, or reject.
**Rule (rework):** Rework is a **NEW dispatch with fresh context and a refined briefing** — never continued work in the failed context. BEFORE any re-dispatch or model escalation, run the harness checklist (P1 / `policies/tooling-policy.md` G2): (1) briefing complete and consistent? (2) context clean? (3) tools/permissions right-sized? (4) hooks/gates wired and actually run?
**Rule (cycle cap, QG-13):** apply `guardrails/quality-gates.md` QG-13:
one initial round plus one fresh re-review by default; further correction-only
reviews only where the delivery contract explicitly requires actual PASS.
Each follow-up uses the immediately previous reviewed commit as its base and
the new correction candidate as its head. Keep all rounds in one lineage;
renaming or splitting rework cannot reset it. Retain verified unchanged-source
coverage and unresolved-finding dispositions coordinator-side. A latest diff
PASS closes only with that complete lineage; self-verification cannot replace it.

**Rule (re-review):** the trigger table (§2.1) re-applies to the correction
diff; mandatory triggers require a NEW fresh Critic within QG-13 and applicable
budgets. No unchanged cleared area or full current-artifact hunt is reopened.
A Critic context is never reused and prior verdict prose is never supplied.
**Rule (no dialogue):** There is never a Critic↔Goldfish dialogue; the Elephant mediates via briefings.
**Why:** Findings without dispositions rot; unbounded rework cycles are the expensive form of grinding; a reused reviewer stops being fresh.
**Check:** The gate decision records the applied trigger row, the disposition per finding, and the cycle count; a telemetry line exists per Critic run; merge blocks without a findings report where the trigger was mandatory.

Model escalation inside rework follows **MP-05** (criterion 3: same task class failed on the implement-tier model despite an improved briefing → next lever is the model).

---

## 4. Escalation ladder (complete)

| Rung | Owner | Hard abort/escalation criterion |
|---|---|---|
| 1 | Goldfish itself | one closed product cause may receive one automatic retry; a matching second signature, unknown cause or exhausted budget → course gate + PO decision brief. Harness leashes: `maxTurns` frontmatter; stop-hook cap 8 consecutive blocks |
| 2 | Critic | delivers findings only — **no dialogue with the goldfish, no own fixes** (read-only) |
| 3 | Elephant | dispositions every finding (fix / reject with justification / the PO); harness checklist BEFORE re-dispatch or model escalation (G2/P1); rework = fresh local context + refined briefing; QG-13 default: one initial review plus one re-review, then self-verification; an explicit actual-PASS criterion permits further immediate correction-diff reviews with retained coverage lineage, subject to existing budgets |
| 4 | the PO | MANDATORY on: blockers, irreversible/externally visible/costly matters, spec↔reality conflict, budget overrun (criterion: `policies/model-policy.md` MP-20) — the QG-13 default round cap alone is not a PO-escalation trigger; apply its self-verification or explicit actual-PASS correction-only route, preserving real budget/course gates |

Normative counterpart: `docs/operating-model.md` — *Evidence, review and recovery* (prose; no flow diagram of this ladder exists — the nearest route overview is the recovery table in `PIPELINE_FLOW.md` — *5. Close deliberately; recover with a bound*). This table is the operational summary of that prose.

---

## 5. Time-shifted second look (irreversible gates)

**Rule:** Before irreversible, externally visible, or costly decisions, put deliberate time distance between draft and final approval (another day, or at least a clearly later session segment); the decision is re-read against spec and register BEFORE the human gate releases.
**Why:** Solo substitute for the team review — time distance replaces the second human (Rensin, *Elephants, Goldfish and the New Golden Age of Software Engineering* — attribution and link: `README.md` — *Acknowledgments*).
**Check:** For irreversible gates, the gate decision documents the time-shifted second look.

---

## 6. Open items

- **DECIDED:** Plugin implementation of the Critic — ONE agent + model invocation parameter (`plugins/pipeline-core/agents/critic.md`; no `critic-critical` fork). Resolves the MP-07 OPEN point (`policies/model-policy.md` MP-07).
- **OPEN (Phase 4):** versioned `--bare` wrapper script + JSON verdict schema file (field-identical to §2.4; today the shape lives as a comment contract in `templates/prompts/critic-review.md`).
- **OPEN (Phase 4):** PreToolUse protection of test paths.
- Canonical prompt wordings shipped (Phase 3): `templates/prompts/critic-review.md` (negative thesis), `templates/prompts/goldfish-task.md`, `templates/prompts/elephant-kickoff.md` (anti-sycophancy).
- **OPEN (Phase 4):** Per-project risk-zone lists and worked trigger examples land with the migration dossiers.
