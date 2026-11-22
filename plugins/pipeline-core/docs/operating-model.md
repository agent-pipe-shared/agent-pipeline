# Agent-Pipeline Operating Model (V3)

> _A German reader copy follows below. English is the normative text._

Agent-Pipeline is a versioned operating model for building software with AI
agents. It gives a project one repeatable way to turn an intent into a
reviewed, evidenced and traceable change. It is deliberately a method and a
set of repo-local controls—not a claim that an AI system is safe, correct, or
autonomous by itself.

This document is the normative process contract. [README](../README.md) is the
product entry point, [PIPELINE_FLOW](../PIPELINE_FLOW.md) is the maintained
user journey, and [SETUP](../SETUP.md) is the task guide. When they disagree,
this document and the applicable ADRs take precedence.

> **Current release: `0.6.2`.** **Phoenix is the completed,
> integrated product foundation** for this release: candidate-bound
> evidence and approvals, deterministic gates before review, recoverable
> delivery records, and typed safe boundaries for external actions. Its
> fail-closed rule is unchanged: absent, stale, malformed, or
> candidate-mismatched evidence cannot become success. **Nova remains an
> active product stream.** This release includes its guided public Driver
> route from an empty directory through onboarding, plan approval, verify
> setup, and the first implementation step for Claude, Codex, and
> Antigravity. A Driver action is a structured contract: runners follow it
> and replace only its declared human-input placeholders. The first trust
> anchor may use an existing key or create a new one. Nova B and
> runner-specific refinement remain open; publication requires the final
> candidate's full release-mode Verify, security, Critic, approval, and remote-readback
> evidence. No native-sandbox, model-identity, or platform claim is implied
> beyond the evidence recorded for that specific runner.

Verify is boundary-aware (ADR-0081). Work, Critic, local-candidate and ordinary
push runs execute the fixed baseline plus every registered area affected since
the bound base. Release, tag, marketplace and publication runs execute the full
registry. The selection and its rule digest are evidence; an unknown path,
missing base or incomplete registration falls back to full execution.

## 1. What the model protects

Agent work often fails in mundane ways: the goal lives only in chat, the agent
checks its own work, a test was never run, a second person cannot reconstruct
why a change happened, or every repository invents a different process. The
model addresses those failure modes with five rules:

1. **The document outlives the chat.** A spec, decision, evidence artifact and
   handover carry the working state; a session is only a cache.
2. **Separate creation from evaluation.** An implementor and a Critic receive
   fresh contexts. A Critic sees the candidate, constraints and evidence—not
   the implementor's reasoning.
3. **Prefer deterministic checks.** Format, lint, types, tests, build and
   configured security checks run before semantic review.
4. **Match ceremony to stakes.** Rigor determines the needed specification;
   risk determines the review depth. Small does not make a security or
   guardrail change low risk.
5. **Keep human judgment explicit.** A human decision role owns priority,
   ambiguous trade-offs, irreversible or externally consequential actions and
   required acceptance. The default display name is `PO`; it is a role, not an
   identity or access-control system.

### Human-approval strength

`gates.human_approval` selects a repository-wide posture for participating
human gates. `signature` is the default and the only strong, cryptographically
attested option. `chat` is permitted only for a PO-classified low-consequence,
non-critical repository. It is recorded as `chat-attributed-unattested`: an
agent may record an explicit chat answer without a key, trust anchor, terminal
command, copy-paste ceremony, or UI/host/TTY attestation. That record is not
proof that a human, account, device, or host supplied the answer.

This choice does not remove deterministic checks, action bindings, or other
non-approval safeguards. It is unsuitable for security-sensitive, regulated,
production-critical, financially consequential, or otherwise valuable
repositories. The policy is intentionally not an automatic materiality
classifier. Existing action-local modes remain governed by
[ADR-0056](adr/0056-push-approval-mode.md) until the installed implementation
recognizes the global selector; no documentation may claim support merely
because the policy exists. [ADR-0076](adr/0076-global-chat-attributed-unattested-approval-mode.md)
is normative for the distinction.

## 2. Roles and boundaries

| Role | Owns | Does not own |
| --- | --- | --- |
| Human decision role (`PO`) | Intent, priority, scope decisions, plan approval where required, acceptance and exceptions. | Rubber-stamping agent claims or acting as an implementation relay. |
| Elephant | Triage, specification, decomposition, dispatch, finding disposition, continuity and close. | Quiet policy decisions or ordinary production implementation. |
| Goldfish | One independently verifiable outcome from analysis and test-case preparation through implementation, targeted checks and fixes; a Correction Goldfish owns one coherent reviewed batch. | Chat-history inheritance, open-ended scope expansion or weakening existing acceptance examiners. |
| Critic | Independent, read-only assessment of a finished candidate and its evidence. | Implementation, access to implementor reasoning, or an unsupported finding. |

“EGM” means the Elephants & Goldfish model: durable written context is more
reliable than a long conversation. In Agent-Pipeline, **Goldfish** is the
fresh-context executor; a separate fresh read-only duty performs spec
readiness, and the **Critic** evaluates the result.

The concrete runner integration differs by host. Claude has the richer native
plugin/hook surface. Codex has its own plugin manifest and pre-tool guard
adapter. Antigravity acts as a headless execution host through the CLI, mapped equivalently to Claude's hook surface via `.agents/hooks.json`. Other runtimes can use the methodology, but must not claim equivalent
hook, tool, isolation or model-routing enforcement without their own evidence.

### Dispatch briefing fields

A Goldfish or Critic dispatch is built from a fixed six-field briefing, never
freehand, whether issued directly (Agent tool) or fanned out through the
Workflow tool's `agent()` call: **Goal** (one observable outcome, not a step
list), **Context files** (the explicit, exhaustive input — nothing else is
assumed known), **DoD checks** (the fixed, non-negotiable acceptance
contract), **Forbidden** (scope boundaries and no-go paths), **Stop
conditions** (when to halt and report instead of guessing or iterating past a
failure), and **Dispatch metadata** (ruleset SHA, model/effort and
justification, worktree, profile, tool budget). The concrete
fill-in-the-blank shape lives in
[`templates/prompts/goldfish-task.md`](../templates/prompts/goldfish-task.md)
and
[`templates/prompts/critic-review.md`](../templates/prompts/critic-review.md);
this list is the field contract those templates instantiate, and a
hand-written briefing that skips the template — including one hand-built
inside a Workflow `agent()` prompt string — is the freehand failure mode
CLAUDE.md's "Dispatch from the template, never freehand" rule exists to
prevent.

## 3. V3 routing: profiles, duties and phases

`pipeline.user.v3` is the routing authority. Generated runtime projections are
derived from it; they are not a second source of truth. A requested model route
is not proof of the model that actually answered.

### 3.1 Profiles

Profiles describe the size and lifecycle shape of the current topic, not a
person or model:

| Profile | Use it for | Process effect |
| --- | --- | --- |
| `mini` | A genuinely small, bounded, reversible change. | Light process; advisory is disabled. Deterministic checks still apply. |
| `feature` | One coherent product or engineering change. | Full feature lifecycle; model-free Advisor capability preflight is required and consultation is on demand. |
| `epic` | Multi-block, architectural or cross-cutting work. | Full lifecycle; model-free Advisor capability preflight is required, consultation is on demand, and plan work is decomposed into smaller deliverable blocks. |

Every profile has a `design_phase` and an `execution_phase`. A **phase** is a
lifecycle state; it is not a profile. A **Sprint** is a planning window that
groups work. Neither term changes a runner or authorizes a shortcut.

### 3.2 Duties

The route registry distinguishes duties such as `implement`, `mechanic`,
`deep`, `readiness`, `critic_normal`, `critic_high_risk` and `advisory`.
`test_author` remains a configurable route key, not a separate role or phase:
one Goldfish writes the criterion-bound tests first and then implements in the
same dispatch (QG-04, the Dispatch step of the lifecycle).
Optional duties are opt-in. Advisor capability preflight is
model-free for `feature` and `epic` and disabled for `mini`. Actual Advisory is
on demand: one concrete question, reason and digest-bound evidence produce a
sanitized receipt rather than an implementation decision.

### 3.3 Stage-0 fast path

The stage-0 fast path is a narrow, self-contained exception (EL-01) letting an
interactive Elephant session execute a change itself instead of dispatching a
Goldfish, at any rigor level
(ADR-0101).
It applies only when a task meets ALL of the following criteria:

1. Touches at most 3 files.
2. Is at most 60 changed lines (additions plus deletions) and one concern.
3. At most 25 of those lines are production logic (code files that are not
   tests).
4. Makes no architecture, schema, public-API, guardrail-hook-CI, dependency,
   or security-surface change. Tests and pins may be changed or added, except
   a test that checks the Elephant's own new logic from the same change.
5. Is trivially `git revert`-able.
6. Has no risk flag set.

If ALL six criteria hold, the interactive Elephant session MAY execute the
change itself. The affected tests are green before the commit; `verify` and
the evidence artifact remain mandatory regardless; the commit carries the
trailer `Dispatch: stage-0 (elephant)`. A Critic run is required only if the
risk flag is set. This exception is scoped exclusively to this definition — it
is not extended by local judgment; anything outside these criteria still
requires a Goldfish dispatch.

### 3.4 Administrative role work and local commits

Backlog registration and planning Markdown are ordinary Elephant role work,
independent of stage-0 implementation size limits. Use the exact administrative
content binding and two-step open-registration precheck in GIT-03/GIT-09/GIT-10.
Local commits do not require PO decisions. This grants no production-code
authorship exception, design approval, push approval or protected-signature
waiver; each remains at its existing boundary. Official ledger projections
follow the real item commit, never a fabricated future commit OID.

## 4. The lifecycle

The maintained visual version is in [PIPELINE_FLOW](../PIPELINE_FLOW.md). The
normative shape is:

1. **Bootstrap.** Confirm the loaded ruleset, V3 authority, calibration,
   current state and verify command before writable work.
2. **Intent and triage.** Classify profile, rigor and risk. An optional design
   pre-stage may clarify a large idea; it never pre-approves a design.
3. **Spec and readiness.** For work above the light path, record outcome,
   non-goals and checkable acceptance criteria. A fresh read-only readiness
   duty tests whether the material is implementable without chat context.
4. **Human plan gate.** Where the project/risk/rigor requires it, present a
   readable PRD and wait for explicit approval before implementation.
   Approval is recorded before the first implementation dispatch; it is never
   inferred from chat, an old plan, or an implementor's confidence. The
   marker mechanism that records it is now mechanically enforced, not
   prose-only. The bound-authority repair `po-authority-acknowledge-apply`
   remains an attended chat-gate ceremony. The earlier staging route
   `bootstrap-acknowledge-*` follows the committed `gates.human_approval`
   posture: `signature` uses the shared `po-human-approval.mjs` proof
   ceremony; `chat` uses the shared attended-TTY ceremony. Both are exact
   PRD/spec-bound external-operator actions for every runner, so an agent's
   own tool call cannot complete the confirming write and the PO is never
   asked to edit a marker line manually. See
   [ADR-0021](adr/0021-prd-po-gate.md) (2026-09-13 addendum) and
   [ADR-0061](adr/0061-uniform-human-approval-ceremony.md) Decision 2.
   **Post-approval continuation.** Once that required plan gate is recorded,
   internal implementation slices and packages within its approved scope
   continue autonomously. Dispatch, required evidence gates, Critic review and
   finding disposition are delivery work, not repeated PO pauses. Do not ask
   for a new PO gate merely because a slice completes. A PO gate is required
   only for a typed blocker, a material scope or authority change, a push or
   other remote action not already admitted by the PHX-2 Human Governance
   Decision Ledger and Authority Resolver contract below, or final feature/epic
   acceptance. This preserves
   the initial plan gate; it does not weaken any required evidence gate.
   **PHX-2 Human Governance Decision Ledger and Authority Resolver transition
   (policy and rollback plan).** The sole possible exception for a remote
   action is a secure Ledger/Resolver proof of one valid, unconsumed,
   unrevoked, unexpired and integrity-bound PO decision. The Resolver must bind
   that decision exactly to one action, remote, ref, candidate and named work
   package; it authorizes no action variant, other remote action, remote, ref,
   candidate or work package. The decision record must not originate from an
   agent, Git history, state, cache, agent journal, lifecycle event, readback,
   runner or AGY. Until this PHX-2 path exists, or whenever its Resolver or
   proof is unavailable, missing or ambiguous, this Pipeline has no executable
   remote-action exception: every remote action remains an explicit PO gate,
   while a PO decision is only proposed Ledger input, never executable
   authority. It must not be promoted, copied or inferred from mutable
   `pushApproval` or other state, CLI input, Git history or metadata, cache,
   journal, lifecycle/readback record, agent record, runner or AGY value.
   Before execution, also stop if the decision is expired,
   revoked, consumed or changed. Its sole lifetime ends at successful exact
   remote readback, or at an explicit revocation or authority change. This
   semantics is platform- and runner-neutral: it applies equally on macOS,
   Windows and Linux and to Claude, Codex and AGY, without making AGY a
   prerequisite. After the action, compare the exact remote ref with the bound
   candidate and update the local public evidence/audit path with the binding
   and observed ref; never include private data or claim success without that
   readback.
   **Authorization/trust-boundary threat-model assessment.** An unbound,
   stale, ambiguous or changed remote action is denied: only the PHX-2
   Ledger/Resolver proof is authority. Remote readback is observation, never
   authority; the audit trail is public-safe and contains no private data.
   **Rollback.** Before the readback, abort the action. After publication,
   never force-push or automatically reverse it: a compensating remote action
   needs new explicit PO authority that names that action, remote and ref.
5. **Dispatch.** Give one Goldfish ownership of one independently verifiable
   outcome through analysis, test-case preparation, implementation, targeted
   checks and fixes. Keep the same live owner while that outcome is active; a
   large outcome may be divided only into vertical sub-outcomes that can each
   be verified independently. Do not dispatch test authorship and implementation
   as separate default phases; inside the one dispatch the order is test-first
   (criterion-bound cases written from the Spec and recorded RED before the first
   production edit, then implementation, then the same cases GREEN; QG-04).
   Independence moves from test authorship to test
   execution: the owner writes the tests, but its self-reported pass is not
   acceptance evidence. The declared targeted checks are executed again outside
   the owner's context (the host's declared item checks after return, then Full
   Verify on the integrated candidate), and a fresh Critic reviews the
   evidence. Criterion-bound regression tests ("pins") follow QG-04 in
   `guardrails/quality-gates.md` and the QUALIFY module in
   `templates/prompts/goldfish-task.md`. The six-field briefing names the outcome, exact
   write/read scopes, original criteria, targeted checks, prohibitions, stop
   conditions and route metadata.

   The Elephant reserves write scopes before dispatch. Work with overlapping
   paths waits until the earlier owner has finished and integrated; a worktree
   does not authorize planned same-file concurrency. Non-overlapping outcomes
   may use the available worker slots, with starts paced to keep integration
   and review queues moving. There is no fixed 3–5 worker ceiling. Never run
   concurrent commits through a shared Git index. If a change exhausts its
   resource budget, checkpoint or block that same outcome with its owner,
   attempt history and recovery pointer; do not silently create horizontal
   analysis, test or fix dispatches.

   Before the first item dispatch, the Elephant predeclares a meaningful
   delivery batch and its review unit. As outcomes finish, the Elephant
   integrates each recorded change into Main and resolves incidental
   conflicts. Freeze the batch’s actual members and integrated scope only after
   integration and before its Critic review; item completion does not trigger
   an automatic Critic. The owner’s targeted evidence remains valid when its
   source and relevant dependencies are unchanged. The Elephant may rerun only
   the affected targeted checks when it manually resolves an integration
   conflict. If evidence is missing or invalid, or relevant dependencies drift
   outside that conflict-resolution act, assign the check or requalification
   to the appropriate Goldfish: the same item owner before integration, or a
   correction/requalification owner after integration. The Elephant does not
   run ordinary targeted tests itself. A singleton batch is for a substantial
   independent delivery or an urgent isolated-risk reason, not an automatic
   consequence of each item finishing. This method is intended to apply across
   Claude Code, Codex and Antigravity, across supported platforms and consumer
   repositories; each source/runtime combination still needs qualification
   before enforcement is claimed.

   The original item owner ends after targeted-green delivery and integration.
   If the full Critic finds corrections, assign one fresh Correction Goldfish
   to the whole coherent batch by default; parallel Correction Goldfish (one
   per affected module, briefed with `parallelCorrection: true`) are admitted
   when every finding is local to one module and architecture ownership
   separates the modules (ADR-0114). Otherwise one Correction Goldfish takes
   the whole batch and carries the findings through test cases, fixes, targeted
   checks and subsequent correction-diff findings until genuine PASS or an
   explicit PO decision (no count of review rounds refuses a correction-diff
   review on its own, D190). Never create unowned per-finding dispatches or
   reset the original batch, members and review lineage; integrate parallel
   module corrections before the single batch correction-diff Critic review.

   The Elephant SHALL treat an absent early progress message as neutral, not as
   a worker failure. Before interrupting a dispatched worker, it SHALL allow a
   reasonable bounded execution window and inspect the worker's status plus the
   emerging owned-file diff. An interrupt requires a concrete error,
   scope/prohibition breach, conflicting mutation, or explicit stop request;
   impatience alone is not evidence. This is orchestration discipline, not a
   claim that a worker has passed its DoD.
6. **Check the Critic boundary.** Run the applicable targeted deterministic
   checks and packet preflight. A candidate-bound Critic-mode Verify receipt
   or a validated diagnostic may admit review while full release-mode Verify
   remains explicitly pending; neither is a full qualification.

   **Owned task verification (ADR-0087).** For an approved owning task whose
   unique suite registration is already committed and whose selected task file
   is still absent, the Coordinator internally invokes the installed plugin's
   fixed scripts/owning-verification-controller.mjs using the inherited Node
   executable and Node arguments, from the canonical repository root:
   --root <canonical-root> --suite <registered-suite-id> --task-source <canonical-absolute-task-content-path>.
   The contained physical task-content file has exactly
   {schema:"pipeline.owning-verification-task-source.v1",suiteId,files:[{path,source}]}.
   These selectors are content, never approval or requester authority. The fixed
   entry authenticates the real approved course through the Source-owned
   requester constructor, binds cleanup, and authors, completes registration
   custody and executes once within the same held runtime and unchanged HEAD.
   Untracked contained Scratch files retain their full physical closure and an
   honest null candidate blob reference. The Coordinator records the actual
   result and preserves typed refusals; it does not advance HEAD, suppress
   hooks, manufacture readiness or rerun an unrelated session-reuse action.
   This is an internal task action, not an additional PO terminal command or
   signature. It supplies focused task evidence; Full Verify remains required.

   The approved Controller check channel uses the same six selectors and a
   contained task-content record with exactly schema
   pipeline.owning-verification-controller-check.v1, suiteId, caseId and variant.
   It invokes only the fixed installed independent controls module within the
   genuine held runtime. The closed case/variant selects one original control
   per course; each actual receipt records that variant without inferring
   sibling PASS. It cannot select a module, export, requester, callback or origin.
7. **Critic, then Full Verify.** Have a fresh Critic review the substantive
   delta after those boundary checks. High-risk, architecture, guardrail and
   security changes receive the required stronger review path. Findings need
   evidence and a disposition. Then run the project's configured Full Verify
   against the reviewed candidate, binding its consumed Critic packet. An
   unchanged deterministic rerun may reuse only the exact content-bound
   Critic/Verify lifecycle receipt. The machine result is evidence of the
   command and outcome, not “looks good”.

   **Collection-block batching (2026-08-25, backlog item
   `pipeline.critic-and-verify-cadence-may-be-too-fine-grained`).** Critic
   and Full Verify gate a deliverable unit, not necessarily one individual
   Goldfish dispatch. Where several independently-scoped Goldfish dispatches
   run within the same session — none of them individually
   guardrail/security/architecture-classified (MP-07) and each already Rigor
   0/1 — the Elephant MAY collect their green, committed results into one
   stated collection block. Each dispatch still needs its applicable targeted
   checks; the block then receives ONE Critic review of the combined diff
   followed by ONE Full Verify, instead of a separate review and Full Verify
   per dispatch. The block size is a bound the Elephant states before
   dispatching (e.g. "this sweep's N items"), so a regression cannot ride
   along unreviewed indefinitely. This does not change a single package's
   correction-review rule: each finished work batch permits one full
   independent Critic review and correction-diff reviews until genuine PASS or
   an explicit PO decision (D190: no round count). There is no full-review rerun. Preserve original coverage and continuous exact-candidate
   lineage; each correction review starts at the immediately preceding
   reviewed candidate and covers only its correction diff and direct
   regressions. Renaming or splitting the same batch does not reset its budget.
   Historical receipts remain readable but do not expand this course. The
   documentation Reader retains its separate two-plus-one budget.
8. **Close.** Synchronize handover and history, preserve evidence, perform the
   required retro and run close extensions. A feature lifecycle is closed only
   after its tracked work is actually complete.

## 5. Rigor, risk and gates

**Rigor** answers “how much written definition does this change earn?”

| Rigor | Minimum shape |
| --- | --- |
| 0 | Small bounded change: short brief and evidence. It never waives verify. |
| 1 | Delta specification with checkable criteria. |
| 2 | Full maintained specification for consequential or broad work. |

**Risk** answers “how independently must it be checked?” A path classified as
architecture, security or guardrail remains high risk even if the diff is one
line. Project calibration and governance rules can raise risk; they do not
silently lower it.

The core gates are: V3/bootstrap authority, required plan approval, the one
verify command, applicable security checks, and Critic review. A skipped
optional security tool is reported as `SKIPPED`, never as `PASS`. Each
configured scanner reads as one of four states — `passed`, `failed`,
`not executed` or `not applicable` — and the normal Verify runs the
configured scanners (`baseline-security`). Under a critical calibration
(`stakes` critical, high, kritisch or hoch) a scanner that did not execute
blocks with `SEC-CLOSE-SCANNER-NOT-EXECUTED`; any other calibration admits it
but still reports it as `not executed`. A critical project with no security
gate configured is refused at Verify, close and push with
`SEC-CLOSE-GATE-NOT-CONFIGURED`, naming the one command that configures the
gate. A typed
unavailable runner capability stops that capability honestly; it is not an
invitation to weaken permissions, invent evidence or change runner/model.

### Gate discipline and autonomous happy path

The compiled repository manifest is the sole source for the number and kind of
human gates. A calibrated two-gate workflow has exactly those two configured
human decision points; it does not acquire additional chat confirmations while
work is in progress. Once the applicable plan gate is recorded, ordinary
implementation is autonomous: bounded edits, focused checks, state readback,
one-line commits, Verify, Critic execution and the next approved block are
agent work.

This includes consuming user projects. After the applicable plan and
deterministic gates pass, the agent prepares and validates the bounded Critic
input, starts the supported review route, monitors it, reads the actual result,
and continues authorized finding disposition and repair. Ordinary Critic
execution needs no additional Pipeline PO approval or obligatory user terminal
step. Use the host's normal execution-permission mechanism where needed; it is
not a new Pipeline PO gate. Actual host/security denials or unavailable
execution must be reported and never bypassed or presented as a review result.
This is a workflow duty, not a guarantee that every host permits execution.
Expressly defined PO gates, review admission, isolation, and correction/review
budgets still apply.

**Plan approval is an execution mandate, not a per-step conversation.** A
recorded PRD/Spec approval covers every implementation choice and recovery
needed to meet its accepted scope: normal design details, task ordering, test
fixes, internal refactors, evidence collection and Critic follow-up. The agent
must decide those matters, record material decisions in governed artifacts, and
return outcomes for acceptance. It must not turn ordinary alternatives or
uncertainty into repeated PO questions. A question is permitted only when
alternatives materially change approved scope, acceptance criteria, priority,
risk, cost, an external or irreversible consequence, or a configured gate.
Present such alternatives together at that boundary; do not serialise them into
implementation-time approval prompts.

**Pipeline-use consent is likewise one bounded bootstrap consent.** When the
human agrees to use the Pipeline in a repository, that authorises its disclosed
local happy path through the first usable kickoff: plans/readbacks, portable
seed, any plan-disclosed local Git initialization, runtime initialization,
restart preparation and kickoff artifacts, and after the kickoff promotion the
provisioning and activation of the mandatory git hooks (plus the runner's own
host-boundary refresh step where it has one, at its declared boundary). The
initial question itself states in a short list what agreeing installs and
activates, so that this step needs no second question. The agent reports the bounded effect
once and then executes the digest-bound steps autonomously; it does not ask the
same human to approve every internal plan digest. A restart resumes this local
onboarding from its sanctioned state. This consent never covers remote/adoption
work, publication, deployment, destructive operations, a scope change, or an
actual configured plan/acceptance gate.

Do not ask the PO to re-approve routine progress, a guard's first denial, a
test retry, a bounded recovery already returned by the system, or a normal
commit. Ask only for a configured decision or acceptance gate, an explicit
scope/priority trade-off, an irreversible or externally consequential action,
or a typed hard block for which the supplied safe recovery actions cannot make
progress. A guard denial is not itself a human gate: execute its exact typed
read-only or lifecycle recovery first. This discipline preserves human
judgment without turning the PO into an implementation relay.

## 6. Evidence, review and recovery

Evidence binds a result to its candidate and records what was actually
observed. It is intentionally narrower than a transcript and should not expose
credentials, private coordinates or unnecessary prompts.

The Critic works from paths/refs, the candidate, constraints and evidence. It
first hunts for defects, then reports only findings it can support. “No
findings” is valid. The Elephant decides whether each finding is fixed,
accepted with a reason, or escalated; it must not silently discard one.

The selected PO direction prospectively gives each meaningful work batch
one full independent Critic review and correction-diff reviews until genuine PASS or an explicit PO decision (D190: no round count); no full-review rerun is
permitted. Renaming or splitting the same batch does not
reset its history. Each correction review starts at the immediately previous
reviewed candidate and examines only its fixes and direct regressions. The
coordinator retains genuine source coverage and continuous receipt/finding-
disposition lineage. Unchanged cleared areas are not reopened; a diff receipt
never claims a new whole-artifact review, and self-verification never supplies
PASS. Execution/cost/course budgets still apply. This document records selected
method; source/runtime admission and durable batch accounting remain to be
qualified before universal enforcement is claimed. The documentation Reader
retains its separate two-plus-one budget.

If a duty is unavailable, a precondition drifts, evidence is stale, a stop
condition fires or the same attempt repeatedly fails, stop the affected work.
Recover from the named artifact or start a newly briefed task; do not continue
by relying on remembered chat context. Destructive Git operations remain
guarded even when a model or prompt asks for them.

## 7. Project calibration and extensions

The portable core is shared; each repository supplies a small committed
calibration and, where used, a declarative manifest, both at the project's
resolved authority tier (`project/*`, else the legacy `.claude/*`; ADR-0046/ADR-0054). The V3 source selects language, routing, profiles,
duties and policy defaults. Use the templates rather than copying an existing
repo's private details.

Typical repository dials are:

- the single `verify` command;
- autonomy, branch and worktree model;
- stakes, constraints and risk zones;
- plan, push and security gate modes;
- human-facing language;
- project-owned guidelines and machine-checkable policies;
- protected test paths and approved ritual extensions.

<!-- capability:governance-example-extensions -->
<a id="capability-governance-example-extensions"></a>

Extensions are optional and bounded: custom PRD/spec/ADR/handover templates,
governance guidelines, policy checks, release/deploy adapters, UI/security
phases and organization-private adapters. They must be configured through the
documented extension points, tested in the adopting repository and kept out of
the public core when they contain private coordinates, credentials or
organization-specific data.

`roles.po.display_label` is an optional V3 presentation setting for the human
decision role. It is plain display text—not an authority mechanism, personal
identity, or non-repudiation claim. The machine role key, approvals, receipts,
and evidence remain exactly `po`; omitted configuration renders the default
`PO`.

`language.human_facing` is the single human-facing language authority in the
compiled runtime. In the Pipeline's own source checkout, the PO-gate language
projection is checked with `node harness/scripts/check-po-gate-authority.mjs`;
a hosted project has no `harness/` and uses the language recorded at onboarding.
User-facing copies must not invent a competing language or approval form.

### Local capability reference: availability is not activation

The following entries name bounded product surfaces, not steps every project
must run. Except where stated as shipped, they are optional explicit local
tools. A source file, test, or inventory entry does not prove that a runner
invoked the tool, that an external service accepted an action, or that a
consumer repository enabled it. Follow the linked command documentation and
your project's authority settings before using one.

<!-- capability:governance-event-ledger -->
<a id="capability-governance-event-ledger"></a>

- **Governance event ledger (optional, host-only):** validates bounded,
  hash-bound decision events when a caller explicitly uses it; it is not an
  automatically active runner hook.

<!-- capability:agent-decision-journal -->
<a id="capability-agent-decision-journal"></a>

- **Agent decision journal (optional, host-only):** validates constrained
  decision-event classes and an unavailable-journaling disposition; it does
  not silently record every agent decision.

<!-- capability:audit-and-evidence-cli -->
<a id="capability-audit-and-evidence-cli"></a>

- **Audit and evidence CLIs (optional, host-only):** explicitly capture, view,
  replay, export, and bundle local evidence. Running them does not publish an
  artifact or prove that an external auditor accepted it. The repository's
  `docs/audit-and-evidence.md` gives further guidance; that guide is not
  bundled into a plugin-only consumer checkout.

<!-- capability:change-control-cli -->
<a id="capability-change-control-cli"></a>

- **Change-control CLI (optional, host-only):** checks a local,
  candidate-bound request. Any external change authorization is separate.

<!-- capability:security-control-catalog -->
<a id="capability-security-control-catalog"></a>

- **Security control catalog (optional, host-only):** resolves applicability,
  evaluation receipts, and waiver expiry. It is neither an automatically
  running scanner nor a substitute for the configured Security gate.

<!-- capability:supply-chain-provenance -->
<a id="capability-supply-chain-provenance"></a>

- **SBOM and provenance contracts (provenance optional, host-only; the SBOM
  is part of every feature close, [ADR-0091](adr/0091-the-software-bill-of-materials-is-part-of-every-feature-close.md)):**
  the close reads the pinned lockfiles (JavaScript, Python, Go, Rust, JVM,
  .NET, Ruby, PHP, Dart, Swift, Elixir, C/C++ and committed CycloneDX files)
  and records the components in CycloneDX 1.6 and SPDX 2.3, or an explicit `not-applicable`;
  `stale`, `invalid`, `partial` and `unsupported` stop the close unless the
  PO's signed override for exactly those findings is recorded. Provenance structures are validated locally;
  nothing here installs scanners or creates an external attestation.

<!-- capability:ai-assisted-hardening -->
<a id="capability-ai-assisted-hardening"></a>

- **AI-assisted change hardening (optional, host-only):** explicitly evaluates
  untrusted change inputs. Its presence as a library or test is not proof that
  a particular runner invoked it as a hook.

<!-- capability:critical-human-authorization -->
<a id="capability-critical-human-authorization"></a>

- **Critical human authorization (shipped, attended, host-only):** a human
  uses the configured local key for consequential actions. Agent inference,
  chat text, and a passing unit test do not mint that proof.

<!-- capability:repair-guidance-cli -->
<a id="capability-repair-guidance-cli"></a>

- **Refusal repair guidance (optional, host-only):** explains which declared
  recovery route, if any, applies to a denial. The explanation grants no
  override and cannot turn a refusal into permission.

<!-- capability:cost-and-benchmark-cli -->
<a id="capability-cost-and-benchmark-cli"></a>

- **Cost and benchmark CLIs (optional, host-only):** inspect admitted local
  usage inputs or run fixed benchmark fixtures. These results are not a
  cross-runner cost forecast for a new consumer project. The repository's
  `docs/cost-and-measurement.md` records the measurement limits; that guide
  is not bundled into a plugin-only consumer checkout.

<!-- capability:error-register-quality-gate -->
<a id="capability-error-register-quality-gate"></a>

- **Error-register quality gate (shipped, host-only):** checks that recurring
  failures have a mechanism, lesson, or explicit deferral. It is a repository
  quality check, not a runner hook.

<!-- capability:organization-policy-packs -->
<a id="capability-organization-policy-packs"></a>

- **Organization policy packs (optional, host-only):** a local CLI evaluates
  or activates a selected pack through its declared contract; merely storing
  a pack does not activate organization-wide controls.

<!-- capability:external-traceability-adapters -->
<a id="capability-external-traceability-adapters"></a>

- **External traceability adapters (optional, host-only):** represent external
  references locally. Provider credentials and external writes require their
  own explicit configuration and authorization.

<!-- capability:human-override-and-maintenance-window -->
<a id="capability-human-override-and-maintenance-window"></a>

- **Human override and maintenance window (optional, attended, host-only):**
  prepare and evaluate bounded exception ceremonies; neither is an agent's
  standing bypass of a guard.

<!-- capability:documentation-quality-gates -->
<a id="capability-documentation-quality-gates"></a>

- **Documentation quality gates (optional, host-only):** explicitly run
  contract, identifier, lifecycle, and reconciliation checks. Passing them
  does not publish the documentation or replace a reader review.

## 8. Operating shapes

| Shape | Practical use | Boundary |
| --- | --- | --- |
| Solo developer | One person can hold the human decision and maintainer responsibilities while fresh execution/review contexts retain useful separation. | The model does not create independent human oversight. |
| Small team | Split decision, implementation and review responsibilities; share calibration, WIP limits, branch policy and push gates. | It does not replace code review, employment responsibilities or access controls. |
| Multi-team organization | Reuse central guidelines, policies and templates; let each repository calibrate local phases, gates and adapters. | It is not IAM, authenticated identity, a legal control framework or a central control plane. |

## 9. Authority precedence

1. The applicable security/host constraints and project configuration.
2. The approved spec/PRD and recorded PO decisions for the active feature.
3. This Operating Model and applicable ADRs.
4. Templates, examples, prompts and user documentation.
5. Chat instructions, memory and unrecorded assumptions.

An exception is valid only when it is explicit, scoped and recorded in the
project's durable state. It does not silently change the underlying rule.

The error register remains the **sole public concrete form authority** for its
bounded triage content; it is not briefing context for a Goldfish or Critic.

## 10. Glossary

- **Acceptance criteria / DoD:** observable checks that define completion.
- **Advisory:** an on-demand, fresh, bounded second opinion for one concrete
  Feature/Epic question; not bootstrap and not approval.
- **Calibration:** the repo-local configuration that adapts the shared model.
- **Critic:** independent fresh-context read-only reviewer.
- **Duty:** a routed unit of work, such as implement or readiness.
- **EGM:** Elephants & Goldfish model; durable documents over conversational
  memory.
- **Evidence:** a machine or receipt-bound record of an observed check/result.
- **Goldfish:** fresh-context owner of one independently verifiable outcome; a fresh Correction Goldfish may own one coherent reviewed batch.
- **Elephant:** long-lived orchestrator for the project lifecycle.
- **Implementation complete:** the Goldfish/Elephant-visible DoD and verify
  checks passed; independent (Critic) review, manual/browser checks, and PO
  acceptance may still be open. Never reported as a bare "done" — see
  PO-accepted, and the hard rule in `CLAUDE.md` ("Hard rules").
- **Phase:** lifecycle state such as design or execution.
- **PO-accepted:** the PO has given explicit sign-off on the delivered work.
  Only PO-accepted work may be described as fully "done" in a completion
  report or handover status.
- **Profile:** `mini`, `feature` or `epic` process shape.
- **Rigor:** required depth of written definition (0, 1 or 2).
- **Risk:** required review depth; independent of diff size.
- **Sprint:** a planning window, not a routing profile or permission.

---

<!-- DE-REFERENCE-BELOW | agents: skip everything below this line; it is a complete German reader copy. English above is normative. -->

# Agent-Pipeline Operating Model (V3)

> _Oben steht die normative englische Fassung. Dieser Abschnitt ist die vollständige deutsche Lesefassung._

Agent-Pipeline ist ein versioniertes Operating Model für Softwareentwicklung
mit KI-Agenten. Es gibt einem Projekt einen wiederholbaren Weg von einer
Absicht zu einer geprüften, belegten und nachvollziehbaren Änderung. Es ist
bewusst eine Methode mit repo-lokalen Kontrollen—keine Behauptung, dass ein
KI-System von allein sicher, korrekt oder autonom ist.

Dieses Dokument ist der normative Prozessvertrag. Das [README](../README.md)
ist der Produkteinstieg, der [PIPELINE_FLOW](../PIPELINE_FLOW.md) die gepflegte
Nutzerreise und [SETUP](../SETUP.md) der Aufgabenleitfaden. Bei Widerspruch
gehen dieses Dokument und die passenden ADRs vor.

> **Aktuelles Release: `0.6.2`.** **Phoenix ist die
> abgeschlossene, integrierte Produktgrundlage** dieses Releases:
> kandidatengebundene Evidenz und Freigaben, deterministische Gates vor dem
> Review, wiederherstellbare Delivery-Aufzeichnungen und typisierte sichere
> Grenzen für externe Aktionen. Seine Fail-closed-Regel bleibt unverändert:
> Fehlende, veraltete, fehlerhafte oder nicht zum Kandidaten passende Evidenz
> kann kein Erfolg werden. **Nova bleibt ein aktiver Produktstrang.** Dieses
> Release enthält seinen geführten öffentlichen Driver-Weg vom leeren
> Verzeichnis über Onboarding, Planfreigabe und Verify-Setup bis zum ersten
> Implementierungsschritt für Claude, Codex und Antigravity. Eine
> Driver-Aktion ist ein strukturierter Vertrag: Runner folgen ihr und
> ersetzen nur die benannten menschlichen Eingabe-Platzhalter. Der erste Trust
> Anchor darf einen bestehenden Schlüssel verwenden oder einen neuen anlegen.
> Nova B und runnerspezifische Verfeinerungen bleiben offen; für eine
> Veröffentlichung braucht es die vollständige Verify-, Security-, Critic-,
> Freigabe- und Remote-Readback-Evidenz des finalen Kandidaten. Daraus folgt
> kein Native-Sandbox-, Modellidentitäts- oder Plattform-Claim über die für
> den jeweiligen Runner festgehaltene Evidenz hinaus.

Verify ist grenzbewusst (ADR-0081). Arbeits-, Critic-, lokale
Kandidaten- und gewöhnliche Push-Läufe führen die feste Baseline plus jeden
seit der gebundenen Basis betroffenen registrierten Bereich aus. Release-,
Tag-, Marketplace- und Veröffentlichungs-Läufe führen die vollständige
Registry aus. Auswahl und Regeldigest sind Evidenz; ein unbekannter Pfad,
eine fehlende Basis oder unvollständige Registrierung fallen auf die
vollständige Ausführung zurück.

## 1. Was das Modell schützt

Agentenarbeit scheitert oft banal: Das Ziel lebt nur im Chat, ein Agent prüft
sich selbst, ein Test lief nie, eine zweite Person kann die Änderung nicht
nachvollziehen oder jedes Repository erfindet einen anderen Ablauf. Das Modell
begegnet diesen Fehlern mit fünf Regeln:

1. **Das Dokument überlebt den Chat.** Spec, Entscheidung, Evidenz und
   Handover tragen den Arbeitsstand; eine Session ist nur ein Cache.
2. **Erzeugung und Bewertung bleiben getrennt.** Implementierung und Critic
   erhalten frischen Kontext. Der Critic sieht Kandidat, Grenzen und Evidenz,
   nicht die Begründung des Implementierenden.
3. **Deterministische Checks gehen vor.** Format, Lint, Typen, Tests, Build
   und konfigurierte Security-Checks laufen vor der semantischen Prüfung.
4. **Der Einsatz bestimmt die Zeremonie.** Rigor bestimmt die notwendige Spec;
   Risiko bestimmt die Reviewtiefe. Klein macht einen Security- oder
   Guardrail-Change nicht risikoarm.
5. **Menschliches Urteil bleibt sichtbar.** Eine menschliche Entscheidungsrolle
   verantwortet Priorität, mehrdeutige Abwägungen, irreversible oder externe
   Folgen und notwendige Abnahme. Die Standardanzeige ist `PO`; das ist eine
   Rolle, kein Identitäts- oder Zugriffssystem.

### Freigabestärke

`gates.human_approval` wählt für teilnehmende menschliche Gates eine
repositoryweite Haltung. `signature` ist Default und die einzige starke,
kryptografisch attestierte Option. `chat` ist nur für ein vom PO als folgenarm
und nicht kritisch eingestuftes Repository zulässig. Es wird als
`chat-attributed-unattested` gespeichert: Ein Agent darf eine explizite
Chat-Antwort ohne Schlüssel, Trust Anchor, Terminalbefehl, Copy-Paste-Ritual
oder UI-/Host-/TTY-Attestierung festhalten. Dieser Record beweist nicht, dass
ein Mensch, Account, Gerät oder Host die Antwort geliefert hat.

Die Wahl entfernt weder deterministische Checks noch Aktionsbindungen oder
andere nicht zur Freigabe gehörende Schutzmaßnahmen. Sie ist ungeeignet für
sicherheitskritische, regulierte, produktionskritische, finanziell relevante
oder anderweitig wertvolle Repositories. Die Policy ist bewusst kein
automatischer Materialitätsklassifizierer. Bestehende aktionslokale Modi bleiben
bis zur Unterstützung des globalen Selektors durch die installierte
Implementierung durch [ADR-0056](adr/0056-push-approval-mode.md) geregelt;
allein die Existenz dieser Policy ist kein Support-Claim.
[ADR-0076](adr/0076-global-chat-attributed-unattested-approval-mode.md) ist für
diese Unterscheidung normativ.

## 2. Rollen und Grenzen

| Rolle | Verantwortet | Verantwortet nicht |
| --- | --- | --- |
| Menschliche Entscheidungsrolle (`PO`) | Absicht, Priorität, Scope-Entscheidungen, nötige Planfreigabe, Abnahme und Ausnahmen. | Agentenbehauptungen abzunicken oder als Implementierungs-Relay zu dienen. |
| Elephant | Triage, Spezifikation, Zerlegung, Dispatch, Befunddisposition, Kontinuität und Close. | Stille Policy-Entscheidungen oder normale Produktionsimplementierung. |
| Goldfish | Ein unabhängig prüfbares Outcome von Analyse und Testfallvorbereitung über Implementierung bis zu gezielten Checks und Korrekturen; ein Correction-Goldfish besitzt ein kohärentes geprüftes Batch. | Chat-Historie zu erben, Scope offen auszuweiten oder bestehende Akzeptanzprüfer zu schwächen. |
| Critic | Unabhängige Read-only-Bewertung eines fertigen Kandidaten und seiner Evidenz. | Implementierung, Zugriff auf Implementierungsbegründungen oder unbelegte Befunde. |

„EGM“ bedeutet Elephants-&-Goldfish-Modell: dauerhafte schriftliche Kontexte
sind verlässlicher als ein langes Gespräch. Bei Agent-Pipeline ist der
**Goldfish** der Ausführer mit frischem Kontext; eine getrennte frische
Read-only-Duty prüft die Readiness einer Spec und der **Critic** bewertet das
Ergebnis.

Die konkrete Runner-Integration hängt vom Host ab. Claude besitzt die
umfangreichere native Plugin-/Hook-Oberfläche. Codex besitzt ein eigenes
Plugin-Manifest und einen PreTool-Guard-Adapter. Antigravity fungiert als headless Execution-Host über die CLI und bildet Claudes Hook-Oberfläche via `.agents/hooks.json` äquivalent ab. Andere Runtimes können die
Methode nutzen, dürfen aber ohne eigene Evidenz keine gleichwertige Hook-,
Tool-, Isolations- oder Model-Routing-Durchsetzung behaupten.

## 3. V3-Routing: Profile, Duties und Phasen

`pipeline.user.v3` ist die Routing-Autorität. Generierte Runtime-Projektionen
werden daraus abgeleitet; sie sind keine zweite Wahrheitsquelle. Eine
angeforderte Modellroute beweist nicht, welches Modell tatsächlich geantwortet
hat.

### Profile

Profile beschreiben Größe und Lifecycle-Form des aktuellen Themas, keine Person
und kein Modell:

| Profil | Verwende es für | Prozesseffekt |
| --- | --- | --- |
| `mini` | Eine wirklich kleine, begrenzte und reversible Änderung. | Leichter Prozess; Advisory ist deaktiviert. Deterministische Checks bleiben Pflicht. |
| `feature` | Eine zusammenhängende Produkt- oder Engineering-Änderung. | Voller Feature-Lifecycle; modellfreier Advisor-Capability-Preflight ist erforderlich, Consultation läuft on demand. |
| `epic` | Mehrblock-, Architektur- oder querschnittliche Arbeit. | Voller Lifecycle; modellfreier Advisor-Capability-Preflight ist erforderlich, Consultation läuft on demand, der Plan wird in kleinere lieferbare Blöcke zerlegt. |

Jedes Profil hat eine `design_phase` und eine `execution_phase`. Eine **Phase**
ist ein Lifecycle-Zustand, kein Profil. Ein **Sprint** ist ein
Planungszeitraum. Keiner der Begriffe ändert einen Runner oder erlaubt eine
Abkürzung.

### Duties

Die Route Registry unterscheidet Duties wie `implement`, `mechanic`, `deep`,
`readiness`, `critic_normal`, `critic_high_risk` und `advisory`.
`test_author` bleibt ein konfigurierbarer Routen-Schlüssel, aber keine eigene
Rolle oder Phase: Ein Goldfish schreibt zuerst die kriteriengebundenen Tests
und implementiert dann im selben Dispatch (QG-04, Schritt Dispatch im Lifecycle).
Optionale Duties sind Opt-in. Der Advisor-Capability-Preflight ist
für `feature` und `epic` modellfrei und für `mini` deaktiviert. Echte Advisory
läuft on demand: Eine konkrete Frage, ein Grund und digest-gebundene Evidenz
erzeugen eine sanitierte Receipt statt einer Implementierungsentscheidung.

## 4. Der Lifecycle

Die gepflegte visuelle Fassung steht im [PIPELINE_FLOW](../PIPELINE_FLOW.md).
Die normative Form lautet:

1. **Bootstrap.** Vor schreibender Arbeit Ruleset, V3-Autorität,
   Kalibrierung, aktuellen Stand und Verify-Befehl bestätigen.
2. **Absicht und Triage.** Profil, Rigor und Risiko klassifizieren. Eine
   optionale Design-Vorstufe darf eine große Idee klären, aber nie ein Design
   vorab freigeben.
3. **Spec und Readiness.** Oberhalb des leichten Pfads Outcome, Nicht-Ziele
   und prüfbare Akzeptanzkriterien festhalten. Eine frische Read-only-Duty
   prüft, ob das Material ohne Chat-Kontext implementierbar ist.
4. **Menschliches Plan-Gate.** Wo Projekt, Risiko oder Rigor es verlangen,
   eine lesbare PRD präsentieren und vor Implementierung auf ausdrückliche
   Freigabe warten.
   Die Freigabe wird vor dem ersten Implementierungs-Dispatch aufgezeichnet;
   sie wird nie aus Chat, einem alten Plan oder Zuversicht der implementierenden
   Person abgeleitet.
   **Fortsetzung nach Freigabe.** Sobald dieses nötige Plan-Gate aufgezeichnet
   ist, laufen interne Implementierungs-Slices und -Pakete innerhalb seines
   freigegebenen Scopes autonom weiter. Dispatch, nötige Evidenz-Gates,
   Critic-Review und Befund-Disposition sind Auslieferungsarbeit, keine
   wiederholten PO-Pausen. Nicht allein wegen des Abschlusses eines Slices ein
   neues PO-Gate einholen. Ein PO-Gate ist nur bei einem typisierten Blocker,
   einer materiellen Scope- oder Autoritätsänderung, einem Push oder einer
   anderen Remote-Aktion, die nicht bereits durch den unten stehenden PHX-2
   Human Governance Decision Ledger und Authority Resolver zugelassen ist,
   oder der finalen Feature-/Epic-Abnahme erforderlich. Das erhält das anfängliche Plan-Gate
   und schwächt kein nötiges Evidenz-Gate.
   **PHX-2 Human Governance Decision Ledger und Authority-Resolver-Übergang
   (Policy und Rollback-Plan).** Die einzige mögliche Ausnahme für eine
   Remote-Aktion ist ein sicherer Ledger-/Resolver-Nachweis einer gültigen,
   unverbrauchten, nicht widerrufenen, nicht abgelaufenen und
   integritätsgebundenen PO-Decision. Der Resolver muss diese Decision genau
   an eine Aktion, ein Remote, einen Ref, einen Kandidaten und ein benanntes
   Arbeitspaket binden; sie autorisiert keine Aktionsvariante, andere
   Remote-Aktion, kein anderes Remote, keinen anderen Ref, Kandidaten oder
   kein anderes Arbeitspaket. Der Decision-Record darf nicht aus einem Agent,
   Git-History, State, Cache, Agent-Journal, Lifecycle-Event, Readback, Runner
   oder AGY stammen. Solange dieser PHX-2-Pfad nicht existiert oder sein
   Resolver bzw. Nachweis nicht verfügbar, fehlend oder mehrdeutig ist,
   existiert für diese Pipeline keine ausführbare Remote-Aktionsausnahme:
   Jede Remote-Aktion bleibt ein ausdrückliches PO-Gate, während eine
   PO-Decision nur vorgeschlagener Ledger-Eingang und nie ausführbare
   Authority ist. Sie darf nicht aus mutablem `pushApproval` oder anderem
   State, CLI-Input, Git-History oder -Metadaten, Cache, Journal,
   Lifecycle-/Readback-Record, Agent-Record, Runner oder AGY heraufgestuft,
   kopiert oder abgeleitet werden. Vor der Ausführung auch bei
   abgelaufener, widerrufener, verbrauchter oder geänderter Decision stoppen.
   Ihre einzige Laufzeit endet mit erfolgreichem exaktem Remote-Readback oder
   einem ausdrücklichen Widerruf bzw. einer Authority-Änderung. Diese Semantik
   ist plattform- und runnerneutral: Sie gilt gleich für macOS, Windows und
   Linux sowie Claude, Codex und AGY, ohne AGY vorauszusetzen. Nach der Aktion
   den exakten Remote-Ref mit dem gebundenen Kandidaten vergleichen und den
   lokalen, öffentlichen Evidenz-/Auditpfad mit Bindung und beobachtetem Ref
   aktualisieren; niemals private Daten aufnehmen oder ohne diesen Readback
   Erfolg behaupten. **Authorization-/Trust-Boundary-Threat-Model-Bewertung.**
   Eine ungebundene, veraltete, mehrdeutige oder geänderte Remote-Aktion wird
   verweigert: Nur der PHX-2-Ledger-/Resolver-Nachweis ist Authority.
   Remote-Readback ist Beobachtung, nie Authority; der Auditpfad ist public-safe und enthält
   keine privaten Daten. **Rollback.** Vor dem Readback die Aktion abbrechen. Nach
   der Veröffentlichung niemals force-pushen oder automatisch zurückbauen:
   Eine gegensteuernde Remote-Aktion benötigt neue ausdrückliche PO-Autorität,
   die Aktion, Remote und Ref benennt.
5. **Dispatch.** Ein Goldfish erhält die Verantwortung für genau ein
   unabhängig prüfbares Outcome von Analyse und Testfallvorbereitung über
   Implementierung bis zu gezielten Checks und Korrekturen. Derselbe aktive
   Owner bleibt zuständig; ein großes Outcome wird nur in vertikale,
   eigenständig prüfbare Teil-Outcomes geteilt. Testautorenschaft und
   Implementierung sind keine getrennten Standardphasen. Die Unabhängigkeit
   verschiebt sich von der Testautorschaft zur Testausführung: Der Owner
   schreibt die Tests, sein selbst gemeldeter Erfolg ist aber kein
   Abnahmenachweis. Die deklarierten gezielten Checks laufen außerhalb des
   Owner-Kontexts erneut (die deklarierten Item-Checks des Hosts nach der
   Rückgabe, danach Full Verify auf dem integrierten Kandidaten), und ein
   frischer Critic prüft die Evidenz. Kriteriengebundene Regressionstests
   („Pins“) folgen QG-04 in `guardrails/quality-gates.md` und dem
   QUALIFY-Modul in `templates/prompts/goldfish-task.md`. Das Briefing nennt
   Outcome, Schreib-/Lesebereiche, ursprüngliche Kriterien, Checks, Verbote,
   Stop-Bedingungen und Route-Metadaten.

   Der Elephant reserviert Schreibbereiche vor dem Dispatch. Überlappende
   Pfade warten, bis der vorige Owner fertig integriert ist; ein Worktree
   erlaubt keine geplante gleichzeitige Arbeit an derselben Datei. Nicht
   überlappende Outcomes nutzen verfügbare Worker-Slots, wobei Starts zur
   Integrations- und Review-Warteschlange passen. Es gibt keine feste Obergrenze
   von 3–5 Workern. Gleichzeitige Commits über denselben Git-Index sind
   unzulässig. Ist das Ressourcenbudget ausgeschöpft, wird dasselbe Outcome mit
   Owner, Versuchshistorie und Wiederaufnahmepunkt gesichert oder blockiert;
   horizontale Analyse-, Test- oder Fix-Dispatches entstehen dadurch nicht.

   Vor dem ersten Item-Dispatch legt der Elephant ein sinnvolles Liefer-Batch
   und dessen Review-Einheit fest. Nach jeder Lieferung integriert der Elephant
   den aufgezeichneten Stand in Main und löst beiläufige Konflikte. Die
   tatsächlichen Mitglieder und der integrierte Umfang werden erst nach der
   Integration und vor dem Critic eingefroren; ein fertiges Item löst keinen
   automatischen Critic aus. Gezielte Evidenz bleibt gültig, wenn Quelle und
   relevante Abhängigkeiten unverändert sind. Der Elephant darf nur die
   betroffenen gezielten Checks erneut ausführen, wenn er selbst einen
   Integrationskonflikt auflöst. Fehlende oder ungültige Evidenz sowie
   relevante Abweichungen von Abhängigkeiten außerhalb dieser Konfliktauflösung
   gehen zum passenden Goldfish für Prüfung oder Requalifizierung: vor der
   Integration an denselben Item-Owner, danach an einen Correction- oder
   Requalifizierungs-Owner. Der Elephant führt keine gewöhnlichen gezielten
   Tests selbst aus. Diese Regel gilt als Ziel für Claude Code, Codex und
   Antigravity, unterstützte Plattformen und konsumierende Repositories; jede
   Quelle/Runtime-Kombination muss vor einer Aussage zur Durchsetzung noch
   qualifiziert werden. Ein Singleton-Batch gilt für eine erhebliche
   eigenständige Lieferung oder ein dringendes isoliertes Risiko, nicht
   automatisch für jedes fertige Item.

   Der ursprüngliche Item-Owner endet nach targeted-green-Lieferung und
   Integration. Meldet der vollständige Critic Korrekturen, erhält ein frischer
   Correction-Goldfish das gesamte kohärente Batch. Dieser Owner führt Befunde
   im selben Kontext durch Testfälle, Fixes, gezielte Checks und weitere
   Korrektur-Diff-Befunde bis zum echten PASS oder zu einer ausdrücklichen
   PO-Entscheidung (D190: keine Rundenzahl). Es gibt keinen eigenen Korrektur-Dispatch pro Item;
   ursprüngliches Batch, Mitglieder und Review-Linie bleiben unverändert.
6. **Critic-Grenze prüfen.** Die anwendbaren gezielten deterministischen Checks und den Packet-Preflight ausführen. Ein kandidatgebundener Critic-Mode-Verify-Receipt oder ein validierter Diagnostic kann die Review zulassen, während der Full-Release-Verify ausdrücklich noch aussteht; beides ist keine vollständige Qualifikation.

   **Eigene Task-Verifikation (ADR-0087).** Für einen freigegebenen Owning-Task
   mit bereits eindeutig committed Suite-Registrierung und noch fehlender
   ausgewählter Task-Datei ruft der Coordinator intern den festen installierten
   Plugin-Einstieg scripts/owning-verification-controller.mjs auf. Er übernimmt
   Node, Node-Argumente und Umgebung unverändert und arbeitet vom kanonischen
   Repository-Root mit --root <canonical-root> --suite <registered-suite-id> --task-source <canonical-absolute-task-content-path>.
   Die physische Task-Inhaltsdatei im Repository enthält genau
   {schema:"pipeline.owning-verification-task-source.v1",suiteId,files:[{path,source}]}.
   Selektoren sind Inhalt, keine Freigabe oder Requester-Autorität. Der feste
   Einstieg authentifiziert den echten freigegebenen Course, bindet Cleanup und
   führt Authoring, Abschluss der Registrierungscustody und die einmalige
   Ausführung innerhalb derselben gehaltenen Runtime bei unverändertem HEAD aus.
   Nicht versionierte enthaltene Scratch-Dateien behalten ihre vollständige
   physische Closure und einen ehrlichen null-Blob-Bezug. Verweigerungen bleiben
   wirksam; kein automatischer Commit, Hook-Bypass oder Start bei Session-Reuse.
   Das ist eine interne Task-Aktion, kein zusätzlicher PO-Terminalschritt oder
   Signaturgang. Die fokussierte Evidenz ersetzt Full Verify nicht.

   Der freigegebene Controller-Testkanal nutzt dieselben sechs Selektoren und
   einen enthaltenen Inhaltsdatensatz mit genau dem Schema
   pipeline.owning-verification-controller-check.v1, suiteId, caseId und variant.
   Nur das feste installierte unabhängige Kontrollmodul läuft innerhalb der
   echten gehaltenen Runtime. Pro Course wird genau eine Originalkontrolle mit
   festem Variantenselektor beobachtet; Geschwistervarianten erhalten dadurch
   kein PASS. Modul, Export, Requester, Callback und Herkunft sind nicht wählbar.

7. **Critic, dann Full Verify.** Den integrierten Batch nach grüner
   deterministischer Kette durch einen frischen unabhängigen Critic prüfen
   lassen. High-Risk-, Architektur-, Guardrail- und Security-Änderungen erhalten
   den vorgeschriebenen stärkeren Reviewpfad. Jeder Befund braucht Evidenz und
   Disposition. Pro Batch gibt es eine vollständige unabhängige Prüfung und
   Prüfungen des jeweiligen Korrektur-Diffs bis zum echten PASS oder zu einer
   ausdrücklichen PO-Entscheidung (D190: keine Rundenzahl). Kein Full-Rerun und
   keine Budgetrücksetzung durch Umbenennung oder Aufteilung. Danach den
   konfigurierten Full Verify auf dem geprüften integrierten Batch ausführen
   und an das verbrauchte Critic-Paket binden. Das maschinelle Ergebnis belegt
   Befehl und Resultat, nicht ‚sieht gut aus‘.
8. **Close.** Handover und Historie synchronisieren, Evidenz bewahren, die
   nötige Retro durchführen und Close-Erweiterungen ausführen. Ein Feature
   endet erst, wenn seine verfolgte Arbeit wirklich abgeschlossen ist.

## 5. Rigor, Risiko und Gates

**Rigor** beantwortet: „Wie viel schriftliche Definition verdient diese
Änderung?“

| Rigor | Mindestform |
| --- | --- |
| 0 | Kleine begrenzte Änderung: kurzer Brief plus Evidenz. Verify entfällt nie. |
| 1 | Delta-Spezifikation mit prüfbaren Kriterien. |
| 2 | Vollständig gepflegte Spezifikation für folgenreiche oder breite Arbeit. |

**Risiko** beantwortet: „Wie unabhängig muss dies geprüft werden?“ Ein als
Architektur, Security oder Guardrail klassifizierter Pfad bleibt High Risk,
auch wenn der Diff nur eine Zeile hat. Projektkalibrierung und Governance-Regeln
können Risiko anheben, aber nicht still absenken.

Die Kerngates sind: V3-/Bootstrap-Autorität, nötige Planfreigabe, der eine
Verify-Befehl, passende Security-Checks und Critic-Review. Ein übersprungenes
optionales Security-Tool erscheint als `SKIPPED`, nie als `PASS`. Eine typisierte
nicht verfügbare Runner-Fähigkeit stoppt diese Fähigkeit ehrlich; sie ist keine
Einladung, Berechtigungen zu lockern, Evidenz zu erfinden oder Runner/Modell zu
wechseln.

Die reguläre Reihenfolge ist: gezielte deterministische Checks und
Critic-Preflight, frischer unabhängiger Critic für den inhaltlichen Diff,
danach Full Verify auf dem geprüften Kandidaten mit Bindung des verbrauchten
Critic-Pakets. Ein Critic-Mode-Verify-Receipt oder eine validierte Diagnose
ersetzt den abschließenden Full Verify nicht. Bei zulässigen, vorab begrenzten
Collection-Blöcken dürfen mehrere risikoarme Dispatches gemeinsam geprüft
werden; ihre gezielten Checks bleiben erhalten, und auf eine gemeinsame
Critic-Runde folgt ein gemeinsamer Full Verify.

### Gate-Disziplin und autonomer Happy Path

Das kompilierte Repository-Manifest ist die einzige Autorität für Anzahl und
Art menschlicher Gates. Ein auf zwei Gates kalibrierter Ablauf hat genau diese
beiden konfigurierten menschlichen Entscheidungspunkte; während der Arbeit
entstehen keine zusätzlichen Chat-Bestätigungen. Sobald das nötige Plan-Gate
aufgezeichnet ist, läuft die gewöhnliche Implementierung autonom: begrenzte
Änderungen, fokussierte Checks, State-Readback, einzeilige Commits, Verify,
Critic-Ausführung und der nächste freigegebene Block sind Agentenarbeit.

Das gilt auch für konsumierende Nutzerprojekte. Nach den nötigen Plan- und
deterministischen Gates bereitet der Agent die begrenzte Critic-Eingabe vor,
validiert sie, startet den unterstützten Review-Weg, überwacht ihn, liest das
tatsächliche Ergebnis und setzt autorisierte Befund-Disposition und Reparatur
fort. Ein gewöhnlicher Critic braucht keine zusätzliche Pipeline-PO-Freigabe
und keinen obligatorischen Terminal-Schritt des Nutzers. Bei Bedarf den normalen
Ausführungsberechtigungsmechanismus des Hosts verwenden; er ist kein neues
Pipeline-PO-Gate. Tatsächliche Host-/Security-Ablehnungen oder nicht verfügbare
Ausführung melden, niemals umgehen oder als Review-Ergebnis darstellen. Das ist
eine Ablaufpflicht, keine Garantie, dass jeder Host die Ausführung erlaubt.
Ausdrücklich definierte PO-Gates, Review-Zulassung, Isolation sowie Korrektur-
und Review-Budgets gelten weiterhin.

**Eine Planfreigabe ist ein Ausführungsmandat, kein Gespräch für jeden
Einzelschritt.** Eine aufgezeichnete PRD-/Spec-Freigabe deckt jede
Umsetzungsentscheidung und Recovery ab, die nötig ist, um den akzeptierten
Scope zu erfüllen: normale Designdetails, Reihenfolge der Arbeit, Test-Fixes,
interne Refactors, Evidenzsammlung und Critic-Nacharbeit. Der Agent entscheidet
diese Punkte, hält materielle Entscheidungen in den governeden Artefakten fest
und legt Ergebnisse zur Abnahme vor. Er darf gewöhnliche Alternativen oder
Unsicherheit nicht in wiederholte PO-Fragen verwandeln. Eine Frage ist nur
zulässig, wenn Alternativen den freigegebenen Scope, Akzeptanzkriterien,
Priorität, Risiko, Kosten, eine externe oder irreversible Folge oder ein
konfiguriertes Gate materiell verändern. Solche Alternativen werden an dieser
Grenze gemeinsam vorgelegt, nicht als Folge von Freigabeaufforderungen während
der Umsetzung.

**Die Zustimmung zur Pipeline-Nutzung ist ebenso eine einmalige, begrenzte
Bootstrap-Zustimmung.** Wenn der Mensch der Pipeline-Nutzung in einem
Repository zustimmt, autorisiert das den offengelegten lokalen Happy Path bis
zum ersten nutzbaren Kickoff: Pläne/Readbacks, portablen Seed, eine im Plan
offengelegte lokale Git-Initialisierung, Runtime-Initialisierung,
Restart-Vorbereitung und Kickoff-Artefakte. Der Agent benennt die begrenzte
Wirkung einmal und führt die digest-gebundenen Schritte dann autonom aus; er
fragt nicht nach jeder internen Plan-Prüfsumme erneut. Ein Neustart setzt dieses
lokale Onboarding aus seinem sanktionierten Zustand fort. Diese Zustimmung
deckt niemals Remote-/Adoption-Arbeit, Veröffentlichung, Deployment,
destruktive Operationen, Scope-Änderungen oder ein tatsächlich konfiguriertes
Plan-/Abnahme-Gate ab.

Den PO nicht erneut für normalen Fortschritt, die erste Guard-Ablehnung, einen
Test-Repeat, eine bereits zurückgegebene begrenzte Recovery oder einen normalen
Commit fragen. Fragen nur bei einem konfigurierten Entscheidungs- oder
Abnahme-Gate, einem expliziten Scope-/Prioritäts-Trade-off, einer irreversiblen
oder extern wirksamen Aktion oder einem typisierten harten Block, für den die
gelieferten sicheren Recovery-Aktionen nicht weiterführen. Eine Guard-Ablehnung
ist kein menschliches Gate: zuerst ihre exakte typisierte Read-only- oder
Lifecycle-Recovery ausführen. So bleibt menschliches Urteil sichtbar, ohne den
PO zum Implementierungs-Relay zu machen.

## 6. Evidenz, Review und Recovery

Evidenz bindet ein Ergebnis an seinen Kandidaten und hält fest, was wirklich
beobachtet wurde. Sie ist absichtlich schmaler als ein Transkript und soll
keine Credentials, privaten Koordinaten oder unnötige Prompts offenlegen.

Der Critic arbeitet aus Pfaden/Refs, Kandidat, Grenzen und Evidenz. Zuerst
sucht er nach Fehlern, dann meldet er nur belegbare Befunde. „Keine Befunde“
ist gültig. Der Elephant entscheidet, ob jeder Befund behoben, mit Begründung
akzeptiert oder eskaliert wird; er darf keinen still verwerfen.

Die ausgewählte PO-Richtung begrenzt jedes sinnvolle Arbeitspaket künftig auf
eine vollständige unabhängige Critic-Prüfung und Prüfungen des
Korrektur-Diffs bis zum echten PASS oder zu einer ausdrücklichen
PO-Entscheidung (D190: keine Rundenzahl); ein vollständiger Prüfungs-Neustart
ist nicht erlaubt. Umbenennen
oder Aufteilen desselben Pakets setzt die Historie nicht zurück. Jede
Korrekturprüfung beginnt beim unmittelbar zuvor geprüften Kandidaten und
betrachtet nur Fixes und direkte Regressionen. Der Koordinator erhält die echte
Quellenabdeckung und lückenlose Receipt-/Befund-Dispositionslinie. Geklärte
unveränderte Bereiche werden nicht erneut geöffnet; ein Diff-Receipt behauptet
keine neue Gesamtprüfung, und Selbstverifikation liefert niemals PASS.
Ausführungs-, Kosten- und Kursbudgets gelten weiter. Dieses Dokument hält die
gewählte Methode fest; Source-/Runtime-Zulassung und dauerhafte Batch-Zuordnung
müssen noch qualifiziert werden, bevor universelle Durchsetzung behauptet
wird. Für den Dokumentations-Reader gilt weiterhin sein eigener
Zwei-plus-eins-Rahmen.

Ist eine Duty nicht verfügbar, driftet eine Vorbedingung, ist Evidenz veraltet,
tritt eine Stop-Bedingung auf oder scheitert derselbe Versuch wiederholt, wird
die betroffene Arbeit gestoppt. Recovery erfolgt aus dem benannten Artefakt
oder über einen neu gebrief­ten Task, nicht aus erinnerter Chat-Historie.
Destruktive Git-Operationen bleiben geschützt, auch wenn ein Modell oder Prompt
sie verlangt.

## 7. Projektkalibrierung und Erweiterungen

Der portable Kern ist gemeinsam; jedes Repository liefert eine kleine
committete Kalibrierung in `.claude/pipeline.json` und, wo genutzt, ein
deklaratives `.claude/pipeline.yaml`. Die V3-Quelle wählt Sprache, Routing,
Profile, Duties und Policy-Defaults. Nutze die Templates, statt private Details
eines anderen Repos zu kopieren.

Typische Repository-Stellschrauben sind:

- der eine `verify`-Befehl;
- Autonomie-, Branch- und Worktree-Modell;
- Stakes, Constraints und Risk Zones;
- Modi für Plan-, Push- und Security-Gates;
- menschlich lesbare Sprache;
- projektspezifische Guidelines und maschinenprüfbare Policies;
- geschützte Testpfade und freigegebene Ritual-Erweiterungen.

Erweiterungen sind optional und begrenzt: eigene PRD-/Spec-/ADR-/Handover-
Templates, Governance-Guidelines, Policy-Checks, Release-/Deploy-Adapter,
UI-/Security-Phasen und organisationsprivate Adapter. Sie müssen über die
dokumentierten Erweiterungspunkte konfiguriert, im übernehmenden Repository
getestet und bei privaten Koordinaten, Credentials oder Organisationsdaten aus
dem öffentlichen Kern herausgehalten werden.

`roles.po.display_label` ist eine optionale V3-Präsentationseinstellung für die
menschliche Entscheidungsrolle. Sie ist sichtbarer Klartext—kein
Autoritätsmechanismus, keine persönliche Identität und keine
Nichtabstreitbarkeitsbehauptung. Maschinen-Rollenschlüssel, Freigaben, Receipts
und Evidenz bleiben exakt `po`; ohne Konfiguration erscheint standardmäßig
`PO`.

`language.human_facing` ist die alleinige öffentliche konkrete Formautorität
für die menschlich sichtbare Sprache der kompilierten Laufzeit. Die
PO-Gate-Sprachprojektion prüft
`node harness/scripts/check-po-gate-authority.mjs`; Nutzertexte dürfen keine
zweite Sprache oder Freigabeform erfinden.

### Lokale Funktionen: Verfügbarkeit ist keine Aktivierung

Diese Funktionen sind begrenzte Produktbausteine, keine Pflichtschritte für
jedes Projekt. Außer den ausdrücklich als ausgeliefert bezeichneten
Funktionen sind es optionale, explizit aufzurufende lokale Werkzeuge. Quellcode,
Tests und Inventareinträge beweisen weder eine Runner-Ausführung noch eine
externe Freigabe oder die Aktivierung in einem Nutzer-Repository.

- **Governance-Event-Ledger (optional, nur Host):** prüft gebundene
  Entscheidungsereignisse bei explizitem Aufruf; kein automatisch aktiver Hook.
- **Agenten-Entscheidungsjournal (optional, nur Host):** prüft begrenzte
  Ereignisklassen und ein „nicht verfügbar“; es protokolliert nicht heimlich
  jede Agentenentscheidung.
- **Audit- und Evidenz-CLIs (optional, nur Host):** erfassen, zeigen, spielen
  und bündeln lokale Evidenz bei explizitem Aufruf. Das ist keine
  Veröffentlichung oder externe Anerkennung. Weitere Hinweise stehen im
  Repository unter `docs/audit-and-evidence.md`; dieser Leitfaden gehört
  nicht zum reinen Plugin-Checkout eines Nutzerprojekts.
- **Change-Control-CLI (optional, nur Host):** prüft eine lokale,
  kandidatengebundene Anfrage; externe Autorisierung bleibt getrennt.
- **Security-Control-Katalog (optional, nur Host):** prüft Anwendbarkeit,
  Receipts und Waiver-Ablauf; er ist weder ein automatisch laufender Scanner
  noch Ersatz für das konfigurierte Security-Gate.
- **SBOM- und Provenienzverträge (Provenienz optional, nur Host; die SBOM ist
  Teil jedes Feature-Close, [ADR-0091](adr/0091-the-software-bill-of-materials-is-part-of-every-feature-close.md)):**
  der Close liest die gepinnten Lockfiles (JavaScript, Python, Go, Rust, JVM,
  .NET, Ruby, PHP, Dart, Swift, Elixir, C/C++ und eingecheckte CycloneDX-Dateien) und hält die
  Komponenten in CycloneDX 1.6 und SPDX 2.3 fest, oder ein ausdrückliches
  `not-applicable`; `stale`, `invalid`, `partial` und `unsupported` stoppen den
  Close, solange keine signierte Übersteuerung des PO für genau diese Befunde
  festgehalten ist.
  Provenienzstrukturen werden lokal geprüft; nichts davon installiert Scanner
  oder erstellt eine externe Attestierung.
- **KI-gestützte Härtung (optional, nur Host):** bewertet nicht vertrauenswürdige
  Änderungseingaben explizit; ein vorhandener Test bedeutet keinen aktiven
  Runner-Hook.
- **Kritische menschliche Autorisierung (ausgeliefert, begleitet, nur Host):**
  Der Mensch nutzt den konfigurierten lokalen Schlüssel. Agentenannahmen,
  Chattext und Tests erzeugen keinen solchen Nachweis.
- **Reparaturhinweise nach Ablehnung (optional, nur Host):** zeigen einen
  deklarierten Recovery-Weg an, falls es einen gibt; sie erteilen keine
  Ausnahmegenehmigung.
- **Kosten- und Benchmark-CLIs (optional, nur Host):** prüfen zugelassene lokale
  Nutzungsdaten oder feste Benchmark-Fixtures. Daraus folgt keine Kostenprognose
  für ein neues Nutzerprojekt. Die Messgrenzen stehen im Repository unter
  `docs/cost-and-measurement.md`; dieser Leitfaden gehört nicht zum reinen
  Plugin-Checkout eines Nutzerprojekts.
- **Error-Register-Qualitätsgate (ausgeliefert, nur Host):** prüft Mechanismus,
  Lehre oder explizite Vertagung bei wiederkehrenden Fehlern; kein Runner-Hook.
- **Organisations-Policy-Pakete (optional, nur Host):** werden über den lokalen
  Vertrag geprüft oder aktiviert; ihre Ablage aktiviert noch keine
  organisationsweite Kontrolle.
- **Externe Traceability-Adapter (optional, nur Host):** stellen externe
  Referenzen lokal dar; Zugangsdaten und externe Schreibaktionen brauchen
  getrennte Konfiguration und Autorisierung.
- **Menschlicher Override und Maintenance Window (optional, begleitet, nur
  Host):** begrenzte Ausnahme-Zeremonien, kein dauerhafter Guard-Bypass für
  Agenten.
- **Dokumentations-Qualitätsgates (optional, nur Host):** führen Vertrags-,
  Identifier-, Lifecycle- und Abgleichprüfungen explizit aus; ein grüner Check
  ist weder Veröffentlichung noch Reader-Review.

## 8. Betriebsformen

| Form | Praktische Nutzung | Grenze |
| --- | --- | --- |
| Solo-Entwicklung | Eine Person kann Entscheidungs- und Maintainer-Verantwortung tragen; frische Ausführungs-/Review-Kontexte schaffen trotzdem Trennung. | Das Modell erzeugt keine unabhängige menschliche Aufsicht. |
| Kleines Team | Entscheidung, Implementierung und Review aufteilen; Kalibrierung, WIP-Limits, Branch-Policy und Push-Gates gemeinsam nutzen. | Es ersetzt weder Code Review noch Arbeitsverantwortung oder Zugriffskontrollen. |
| Multi-Team-Organisation | Zentrale Guidelines, Policies und Templates wiederverwenden; jedes Repo kalibriert lokale Phasen, Gates und Adapter. | Es ist kein IAM, keine authentifizierte Identität, kein Rechtskontrollrahmen und keine zentrale Control Plane. |

## 9. Autoritätsreihenfolge

1. Geltende Sicherheits-/Host-Grenzen und Projektkonfiguration.
2. Freigegebene Spec/PRD und aufgezeichnete PO-Entscheidungen des aktiven Features.
3. Dieses Operating Model und passende ADRs.
4. Templates, Beispiele, Prompts und Nutzerdokumentation.
5. Chat-Anweisungen, Memory und nicht dokumentierte Annahmen.

Eine Ausnahme ist nur gültig, wenn sie explizit, begrenzt und im dauerhaften
Projektstand aufgezeichnet ist. Sie ändert die zugrunde liegende Regel nicht
still.

Das Error Register bleibt die **alleinige öffentliche konkrete Formautorität**
für seine begrenzten Triage-Inhalte; Goldfish und Critic erhalten es nicht als
Briefing-Kontext.

## 10. Glossar

### H5 Close-Koordinator

Feature-Schließen folgt einer einzigen, wiederaufnahmefähigen Zustandsmaschine
mit Checkpoint, getrackten Abschlussmutationen, Kandidaten-Freeze und exakt
gebundener Verifikation. Lokales Schließen (`closed-local`) benötigt keinen
Push; Veröffentlichung und Readback sind getrennte, autorisierte Übergänge.

- **Acceptance Criteria / DoD:** Beobachtbare Checks, die Abschluss definieren.
- **Advisory:** On-demand, frische und begrenzte zweite Meinung zu genau einer
  konkreten Feature-/Epic-Frage; weder Bootstrap noch Freigabe.
- **Calibration:** Repo-lokale Konfiguration zur Anpassung des gemeinsamen Modells.
- **Critic:** Unabhängiger Read-only-Reviewer mit frischem Kontext.
- **Duty:** Geroutete Arbeitseinheit, etwa Implementierung oder Readiness.
- **EGM:** Elephants-&-Goldfish-Modell; dauerhafte Dokumente statt Gesprächsmemory.
- **Evidence:** Maschinen- oder Receipt-gebundener Nachweis eines beobachteten Ergebnisses.
- **Goldfish:** Outcome-Owner mit frischem Kontext; ein frischer Correction-Goldfish kann ein kohärentes geprüftes Batch übernehmen.
- **Elephant:** Langlebiger Orchestrator des Projekt-Lifecycles.
- **Phase:** Lifecycle-Zustand wie Design oder Execution.
- **Profile:** Prozessform `mini`, `feature` oder `epic`.
- **Rigor:** Tiefe der nötigen schriftlichen Definition (0, 1 oder 2).
- **Risk:** Nötige Reviewtiefe, unabhängig von der Diffgröße.
- **Sprint:** Planungszeitraum, kein Routingprofil und keine Berechtigung.
