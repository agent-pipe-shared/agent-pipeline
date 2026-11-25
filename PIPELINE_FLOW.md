# Pipeline Flow — the V3 option guide

> _German reader version: [Pipeline Flow auf Deutsch](PIPELINE_FLOW.de.md)._

This is the **one maintained visual guide to the user-facing V3 flow**. It helps
you choose a route and understand who does what. V3 is the current generation of
the Pipeline's configuration and flow: the project's `pipeline.user.yaml` plus
generated runtime settings, with a registered route for each profile, phase,
runner and duty. This guide is not permission to skip a
gate or change a project. The active PRD and Spec define the work; the
[Operating Model](docs/operating-model.md), the project's `pipeline.user.yaml`,
its optional manifest, and its project calibration define the applicable
contract. If this guide disagrees with one of them, use that source.

## Start here: one change, one honest route

<!-- capability:specialist-agent-roles -->
<a id="capability-specialist-agent-roles"></a>

Bring an outcome in plain language: a bug to fix, a feature to add, or a
refactor to make safer. The **Elephant** (the main session that dispatches,
called the Coordinator in the delivery steps; see the
[terms](docs/README.md#terms-used-across-these-documents)) turns it into a bounded written task;
fresh **Goldfish** contexts implement bounded packages; a read-only **Critic**
checks the result independently. You remain the human decision-maker at the
approval and escalation points.

Two more reviewers appear in the tables. The **readiness reviewer** is a fresh,
read-only reviewer that checks the design and Spec before you approve them. The
**Advisor** is an on-demand, read-only consultant for one concrete question in
an `epic` or `feature`. It needs your Advisor and Critic export consent. It
gives advice only: it is never a gate and never replaces the Critic or the
readiness reviewer.

These terms come up throughout:

- A **profile** (`epic`, `feature`, or `mini`) is the V3 *session envelope*. It
  selects the registered route and allowable lifecycle ceremony. It is not a
  priority label and it does not replace risk assessment.
- **Rigor** (0, 1, or 2; the README calls these issue-only, delta-spec and
  spec-anchored) decides how much written specification a change earns.
  **Risk** (low, medium, or high) decides how much independent review it needs.
  A tiny guardrail change can therefore be high risk.
- A **Sprint** is a planning grouping for related work. It is not a profile and
  does not select a model or bypass a gate.
- A **Phase** is a lifecycle position: `design_phase` shapes and approves work;
  `execution_phase` delivers it. A phase is not a profile.

The Elephant proposes the profile from the shape of the task, and you confirm it
with the design approval (for a `mini`, with the plan acknowledgement, which is
the same decision). Before delivery work the Elephant runs
`/pipeline-core:pipeline-start` with that profile. Its confirmation is bootstrap
evidence: it validates the V3 source/runtime projection, calibration, applicable
state, and available verify gate. It uses the active profile and phase.

## The primary journey

```mermaid
flowchart LR
    SP[Approved current Spec] --> PF[Preflight: route, authority, capacity, scope]
    PF --> G[One Goldfish: complete outcome, tests, code and targeted fixes]
    G --> CM[Coordinator commits a clean candidate]
    CM --> VE[One configured verify command]
    VE -->|green evidence| CR[Fresh read-only Critic]
    VE -->|red evidence| RE[Classified recovery]
    CR -->|clear / disposition| FV[Final full Verify bound to review]
    FV -->|green| CO[Close]
    FV -->|red| RE
    CR -->|correction| RE
    RE -->|allowed correction| PF
```

The full route with every optional branch is the diagram in
[section 3](#3-deliver-in-independently-checkable-packages).

The arrows do not promise that every change visits every box. The tables state
when a branch exists, who owns it, the evidence that makes it real, and where it
returns.

## 1. Confirm the V3 profile before bootstrap

<!-- capability:v3-routed-duties -->
<a id="capability-v3-routed-duties"></a>

V3 routes name the duty, selected runner, required evidence and declared
unavailability behavior before work is dispatched. The route is a declared
contract; availability still has
to be observed on the current host, and an unavailable route is not silently
replaced with a different provider.
Check the route's runner capability and evidence requirements for the current
repository and host before relying on it. A route declaration alone is neither
a successful dispatch nor proof that the selected model actually ran.

<!-- capability:v3-work-profiles -->
<a id="capability-v3-work-profiles"></a>

| Profile | Enter it when | Owner | Evidence / guard | Rejoin or stop |
|---|---|---|---|---|
| `epic` | Work spans architecture, several blocks, or a broad coordinated outcome. | Elephant proposes and acts; you decide material scope and confirm the profile. | Registered V3 `epic` route plus model-free V2 capability state and assurance. Consultation exists only for one concrete demand. | Continue to triage immediately; capability `unknown` or `unavailable` is honest evidence, not a bootstrap timeout or consultation result. |
| `feature` | A bounded product change still needs normal design and delivery discipline. | Elephant proposes and acts; you confirm the profile. | Registered V3 `feature` route plus model-free V2 capability state and assurance. Consultation exists only for one concrete demand. | Continue to triage immediately; session start, resume and Compact never launch an Advisor. |
| `mini` | A genuinely small, tightly bounded feature or hotfix. | Elephant proposes and acts; you confirm the profile. | V3 `mini` route; advisory is deliberately disabled. The light boundary is about five files, no guardrail/canonical files, and no new dependency. | Continue on the light path. If scope grows or a protected surface appears, escalate to `feature` or `epic` and re-enter the full path. |

Profile comes from the active feature and task shape, not from an old
`advisor`, `design-first`, or `speed` label. Those are not V3 profiles.

Three terms in the table:

- **Capability state** (the "V2 capability state") is a record, written at session
  start by a check that calls no model, of whether an Advisor could run on this
  host. `unknown` or `unavailable` is an honest answer, not an error.
- **Triage** is the step where the Elephant records the task's rigor and risk and
  decides whether a design phase is needed ([section 3](#3-deliver-in-independently-checkable-packages)).
- **Consultation** is one Advisor answer to one concrete question. Session start,
  resume and Compact never start one.

## 2. Decide the amount of design and review

| Decision | Enter condition | Owner | Evidence | Rejoin |
|---|---|---|---|---|
| Optional design phase | The problem, alternatives, user experience, architecture, or task cut needs deliberate exploration. | Elephant; human decides material trade-offs. | Written options, chosen direction, non-goals, and acceptance criteria. | Rigor/risk triage, then PRD/Spec. |
| Rigor 0 | A genuine tiny, reversible change with no architecture, schema, public API, test, guardrail, dependency, or security-surface impact. | Elephant. | Short bounded brief and normal verify evidence. | Execution preflight; no full PRD path unless risk still requires it. |
| Rigor 1 | A normal change needs a delta Spec with checkable acceptance criteria. | Elephant. | Current PRD/Spec and explicit approval where required. | Readiness/approval, then execution. |
| Rigor 2 | Architecture, guardrail, core-contract, or otherwise substantial work. | Elephant and human at the approval gate. | Maintained Spec, mandatory readiness result, explicit PRD approval, and current bindings. | Execution only after all required evidence is current. |
| High risk | Sensitive security, guardrail, architecture, irreversible, costly, or externally visible impact — regardless of line count. | Elephant classifies; human resolves ambiguous stakes. | Recorded risk, stronger Critic route, and configured security evidence. | Critic and human gates apply before close. |

**PRD, Spec, and readiness.** A PRD expresses product intent; a Spec expresses
the implementable contract and acceptance criteria. Explicit human PRD approval
is mandatory for rigor 1 or 2, and for high risk. A readiness review is mandatory
for rigor 2, architecture/guardrail/core-contract work, or high risk; otherwise
the Elephant may elect it. A fresh, read-only reviewer must be able to understand
and implement the document from the document alone. Gaps return to the Spec, then
a *new* reviewer checks it again. Neither an optional readiness decision nor a
`mini` profile bypasses a mandatory approval.

## 3. Deliver in independently checkable packages

The full route, from intent to a closed change:

```mermaid
flowchart TD
    I[Intent: feature, fix, or refactor] --> P{Confirm active V3 profile}
    P --> B[Bootstrap session using that profile]
    B -->|Epic or Feature| A[Model-free Advisor capability preflight]
    B -->|Mini| T[Triage]
    A --> T
    T --> D{Design useful or required?}
    D -->|yes| DS[Design phase: options, UI when applicable, and acceptance criteria]
    D -->|no| RR[Rigor and risk recorded]
    DS --> RR
    RR --> EL{Epic or Feature?}
    EL -->|yes| AQ{Concrete Advisor question and reason?}
    EL -->|no (Mini)| S
    AQ -->|yes| AC[Demand-bound fresh read-only consultation]
    AQ -->|no| S
    AC --> S
    S[PRD and Spec as required]
    S --> R{Readiness required or elected?}
    R -->|yes| RD[Fresh read-only readiness review]
    RD -->|gaps| S
    RD -->|ready| G{Explicit human PRD approval required?}
    R -->|no| G
    G -->|yes, approved| X[Execution preflight and dispatch]
    G -->|no, valid fast path| X
    X --> IM[One Goldfish owns analysis, tests, code and targeted fixes for one outcome]
    IM --> CM[Coordinator integrates and commits; clean candidate]
    CM --> V[Configured verify creates machine evidence]
    V -->|red| RC[Classify and recover]
    V -->|green| SQ{Security required?}
    SQ -->|yes| SEC[Security evidence]
    SQ -->|no| GQ{Governance required?}
    SEC --> GQ
    GQ -->|yes| GOV[Guideline or policy evaluation]
    GQ -->|no| C[Fresh independent Critic]
    GOV --> C
    C --> CR[Critic result and disposition]
    CR -->|correction needed| RC
    CR -->|clear or disposition recorded| FV[Final full Verify bound to the reviewed candidate]
    FV -->|red| RC
    FV -->|green| HD[Your acceptance of the delivered candidate]
    HD -->|accepted| CL[Close feature lifecycle]
    HD -->|rejected| RC
    CL --> PU[Your push approval for the exact commit, then the agent pushes]
    PU --> REL{Release phase declared?}
    REL -->|yes| RP[Release evidence and human promotion gate]
    REL -->|no| DONE[Closed change]
    RP --> DONE
    RC -->|bounded correction| X
    RC -->|limit, ambiguity, or conflict| PO[Human course decision or stop]
    PO -->|approved new direction| T
```

Guardrails and the Codex host bridge are not delivery steps; they are described
in the [host-boundary reference](#optional-execution-and-host-boundary-reference).

| Step | Owner | Meaning | Evidence and boundary |
|---|---|---|---|
| Preflight | Elephant and deterministic checks. | Current PRD/Spec, profile/phase route, capacity, scope, and authority bindings still match. | A mismatch defers or opens a course decision; it never becomes an informal dispatch. |
| Tests within the item | Item Goldfish (the Goldfish that owns one work item). | Prepare test cases and add regression tests in the same context as the implementation. | Keep the existing tests that check the acceptance criteria; expose and justify necessary changes for independent review. Map assertions to original criteria and show that a test fails (RED) because of the product defect. |
| Implement | Item Goldfish. | Own one complete, independently verifiable acceptance criterion or backlog outcome through targeted checks and fixes. | Fan-out itself is advisory: the Elephant schedules disjoint files and colliding items wait. The overlap refusal is enforced: the dispatch guard refuses overlapping write scopes by default ([details](docs/parallel-work.md)). Original owners end after tested delivery and integration. |
| Candidate commit | Coordinator or authorized host, after validating the returned package. | Integrate the bounded result and create a clean committed candidate before candidate-bound Verify. | Record the actual commit and tree; a Child's proposed commit or a dirty checkout is not a substitute. |
| Verify — mandatory | Coordinator invokes the configured evidence producer on the committed candidate. | Mode `work` after a delivered package, mode `critic` on the batch handed to the Critic, mode `push` before a push. These boundary-aware modes run the fixed baseline plus registered changed-area commands; `candidate` and `release` modes run the one configured project command. Running the project command alone does not create the Verify receipt. | Green means the producer wrote an exact machine-written evidence artifact for the candidate. Red is evidence of failure, not partial success. |
| Critic — mandatory | Fresh read-only Critic; Elephant owns disposition. | Review code and tests against original criteria once per coherent batch declared before dispatch and frozen after integration. | Round one reads the whole batch; every later round reads only the correction diff, and there is no round cap. Review rules: [Usage](docs/usage.md#review-rounds). |
| Final Verify — mandatory | Coordinator runs the configured full evidence producer once after the substantive Critic review; this is part of every delivery; `release` mode is used when a release is declared. | The `candidate`-mode (or `release`-mode) receipt binds the reviewed candidate and consumed Critic packet; corrections return through review. | The exact committed candidate needs a passing final receipt before close or promotion. |
| Acceptance — always required | You, at the close. | You accept or decline the delivered candidate. No profile, rigor or setting skips it. | A decline returns the feature to a correction round. |
| Push — approval required | The agent prepares; you sign; the agent pushes. | The agent runs `push-init`, you sign the one passphrase prompt for the exact commit, the agent records it with `approve-push` and runs `git push`. Strength is `gates.push_approval`: `signature` (default) or `chat`. | The push gate is blocking by default. A signed release covers the push of its release commit. Steps: [Usage](docs/usage.md#push-approval). |


One item owner keeps analysis, test preparation, code and targeted fixes together
to reduce handoffs. The trust tradeoff is a shared blind spot in code and tests.
Preserved examiners and independent Critic judgment against the original criteria
remain essential; tests alone are not acceptance. The Coordinator preserves
deliveries and does not routinely repeat targeted checks. A manual merge conflict
requires the affected checks; drift or missing evidence means a fresh Goldfish
must re-run and re-confirm the item's checks. Full Verify then qualifies the
integrated reviewed candidate once. This applies to every risk tier.

Verify modes and the reviewed base: [Verify a consumer project](docs/usage.md#verify-a-consumer-project).

> **For plugin maintainers:** the release procedure for the distributed plugin
> itself is [push and release flow](docs/push-release-flow.md). A repository that
> merely uses the installed plugin follows the Push row above and
> [Usage](docs/usage.md#push-approval) instead.

## 4. Optional branches are explicit, not implied

<!-- capability:release-planning-controls -->
<a id="capability-release-planning-controls"></a>

| Branch | It exists only when | Owner | Evidence | Rejoin / terminal state |
|---|---|---|---|---|
| Security | The manifest declares the security phase or task risk requires its configured checks. | Deterministic security harness; Elephant owns disposition. | Scanner status and exact-candidate evidence. `SKIPPED` is not `PASS`; `ERROR` fails closed. | A policy-acceptable result rejoins Critic/close. Findings or unavailable required checks enter recovery or stop. |
| UI design | The project has UI work (`has_ui`) or the task declares UI design. | Elephant and the appropriate design owner; human decides material experience trade-offs. | Design decision and UI acceptance criteria, not a visual assertion alone. | Rejoin Spec/readiness before implementation. No UI branch means no implied UI review. |
| Governance | The project configures guidelines or policies under its governance paths. | Project/team owner supplies rules; Elephant applies them to the task. | Valid configured inputs, declared policy mode, and resulting review/gate evidence. | Advisory guidance informs design; enforcing requirements rejoin the relevant gate or block. This is not central IAM or a control plane. |
| Release / promotion | The project declares a `release` section. | Release adapter and human promotion gate. | Per-environment evidence, rollback anchor, and deploy-log record. | Test promotion precedes production approval. Without a `release` section, this branch does not exist or add a release gate. |

## Integration and update boundaries

<!-- capability:parallel-sprint-promotion-gates -->
<a id="capability-parallel-sprint-promotion-gates"></a>

Independent packages can run in parallel only when their files and state do
not overlap. Integration advances the explicitly selected merge-ready Sprint;
protected or overlapping baseline changes require bounded impact review before
promotion. How packages that run side by side are kept apart is in
[parallel work](docs/parallel-work.md).

<!-- capability:pipeline-update-channels -->
<a id="capability-pipeline-update-channels"></a>

The update channels (`alpha`, `beta`, `stable`) decide which line of the
Pipeline you follow. What each one means and how to choose is in
[SETUP](SETUP.md#update-channels); choosing a channel does not itself install,
activate or verify an update.

## 5. Close deliberately; recover with a bound

<!-- capability:continuity-and-handover -->
<a id="capability-continuity-and-handover"></a>

**Close** is not merely “the code merged.” It synchronizes verify evidence,
result/state, handover, documentation, telemetry, and a self-retro. Use
`/pipeline-core:close-feature` when the active feature lifecycle is complete.
`/pipeline-core:close-block` is reserved for finalizing a stopped topic or a
real runtime transfer. If a project has a release branch, release/promotion
follows the close boundary under its own evidence and approval rules.

<!-- capability:session-and-delivery-skills -->
<a id="capability-session-and-delivery-skills"></a>

The plugin ships skills for starting a session, bounded advice and observation
intake, technical and reader-facing review, and deliberate closeout. They make
those steps discoverable, but a skill does not itself approve a plan, commit,
or release.
In a consuming repository, use the relevant skill at its named lifecycle step;
its output still needs the repository's configured checks and any applicable
human decision before the next protected action.

| Situation | Owner | Allowed recovery | Rejoin / stop |
|---|---|---|---|
| Deterministic gate is red with a known product cause | Goldfish, then Elephant. | One automatic product retry at the same cause (two total attempts). | A passing retry returns to the deterministic gate/normal review. A second failure opens a human course decision. |
| Trusted environment fault before product work | Elephant. | One narrow, fresh environment failover with frozen authority and no delegation. | On success resume bounded work; on another fault or an unproven cause, stop for a course decision. |
| Critic finding needs semantic correction | One fresh Correction Goldfish (the Goldfish that fixes a review batch) owns the batch by default. Parallel module-scoped Correction Goldfish are allowed only when every finding is local to one architecture module and the modules' owned paths are disjoint (the decision record ADR-0114). | Coherent batch repair (or integrated module-disjoint corrections), then reviews of the correction diff only, as in the [review rounds](docs/usage.md#review-rounds). | Stop on PASS. There is no round cap; an unresolved loop goes to a course decision. Renaming or splitting a batch never buys a new full review. |
| Spec, scope, evidence, or authority drift | Elephant and human as needed. | Re-plan or re-approve; never carry stale approval into a changed contract. | Return to triage, Spec, readiness, or approval — whichever became stale. |
| Unknown cause, repeated signature, exhausted budget, or conflict | Human decision-maker. | Continue with a new direction, defer, or stop. | No unbounded retry loop and no success claim without required evidence. |

<!-- capability:handover-hard-size-gate -->
<a id="capability-handover-hard-size-gate"></a>

On Claude and Antigravity (not Codex), a hook refuses a handover write that
would reach the configured hard size limit, unless the write makes the file
smaller, so an oversized handover can still be repaired. The guard is not a
universal write boundary. For a refused write, shorten or split the handover and
retry. A permitted edit is not evidence that every other handover or repository
policy has passed.

## Optional execution and host-boundary reference

<!-- capability:afk-capability-workers -->
<a id="capability-afk-capability-workers"></a>

The Claude-only AFK (away from keyboard) worker, a background helper that runs
while you are away, can return one bounded analysis proposal from
allowlisted repository inputs after activation. It cannot run commands,
change files, approve, commit or dispatch more workers.
The orchestrating session remains responsible for checking the proposal
against current project evidence and deciding whether to act. No background
proposal becomes project authority merely because the worker returned it.

<!-- capability:local-worker-supervision -->
<a id="capability-local-worker-supervision"></a>

Local worker supervision is an opt-in host operation for planning, inspecting,
cancelling and cleaning up worker leases. Running a provider-backed worker
requires a separate explicit flag; the supervisor does not claim OS isolation
or make background execution the default.
Use its status and recovery receipts to distinguish a finished worker from
one that is still running or requires cleanup. A completed process does not by
itself establish that the product result was verified or delivered.

<!-- capability:deterministic-verification -->
<a id="capability-deterministic-verification"></a>

For an audit-facing delivery, retain the candidate-bound Verify receipt with
the package: it identifies the command, candidate, tree, suites, and result.
A red, skipped, stale, or mismatched receipt is evidence of its limitation,
not a green result. [Audit and evidence](docs/audit-and-evidence.md) explains
what a review package can contain and what it cannot prove.

<!-- capability:claude-hook-safety -->
<a id="capability-claude-hook-safety"></a>

Where the Claude hook integration is installed and active, configured guards
check command, write-path, plan, test-path, push and lifecycle-readiness
actions at the host boundary. Antigravity's hook enforcement is host-dependent
(native hook measurement is pending). These controls do not imply that a
different runner exposes the same hook events.
Confirm the installed plugin copy and the host's active hook registration
before relying on a denial or approval. Repository source code alone cannot
prove that a particular user's runner enforced the hook during a session.

<!-- capability:codex-host-hook-bridge -->
<a id="capability-codex-host-hook-bridge"></a>

Codex's host bridge applies only the command and write-path policy exposed by
that host. It does not imply Claude-style hook delivery or universal enforcement.

## Support boundary and current scope

This guide describes the V3 process and its configuration points. A repository
rule is not host-wide enforcement; a governance path is not IAM; and a machine
gate does not prove every semantic property.

Release status of `0.7.0`: see the [overview](docs/overview.md).

The optional manifest is `.claude/pipeline.yaml`; where the calibration file
lives is in
[SETUP step 2](SETUP.md#2-complete-project-calibration-after-onboarding).

For the normative details, read the [Operating Model](docs/operating-model.md).
For adoption and migration, use [SETUP](SETUP.md) and
[migration](docs/migration.md). Pipeline-source migration commands belong to
the occasional maintainer path, not this consumer lifecycle; [SETUP](SETUP.md)
covers that path and the ordered runner binding, restart, classification, and
adoption procedure. For optional deployment, see [deploy](docs/deploy/README.md).
