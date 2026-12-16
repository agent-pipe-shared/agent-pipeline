# Implementation dispatch and ordinary continuation

Load when a ready Elephant starts an approved implementation dispatch or
prepares its Critic review. A recorded PRD/Spec approval mandates execution
of its accepted scope; no new PO touch is needed for routine work.

Goldfish dispatch begins with the first implementation edit under an `epic`
or `feature` profile. The Elephant does not write the diff. A `mini` profile
is the sole direct-implementation exception — Elephant implements directly by
default, while optional Goldfish slicing and dispatch remain permitted whenever
splitting work is helpful. Build the dispatch briefing
from `templates/prompts/goldfish-task.md`, never freehand. For Workflow fan-out
load `references/workflow-dispatch.md`. This is a followed instruction, not a
technically guard-enforced one; a skipped dispatch creates no refusal to
catch later. Fan-out is the default: with a governed queue, `slice-queue.mjs wave`
returns the independent ready slices to dispatch together (see "Fan-out is the
default" in that file); serial is a recorded deviation (`defer` with a reason).
Slices that write the same file are one slice. Read `serialDepth` from
`module-slice-proposal.mjs` or `slice-queue.mjs wave` before the first dispatch;
the advisory threshold is 3. A real provider-before-consumer order deeper than 3
emits a non-blocking advisory warning (`MSP-SERIAL-DEPTH` / `SQ-SERIAL-DEPTH`)
and proceeds without extra PO confirmation (`--max-serial-depth <n>` adjusts the
warning threshold).
When a ready wave has two or more independent slices on disjoint write scopes
(such as sibling domain modules after a shared foundation slice is integrated),
dispatch the ready wave in parallel on every runner rather than serializing them:
- **Claude Code (`Agent`):** prepare siblings together via `prepare-dispatch.mjs wave` (or multiple `--package` flags) and launch multiple `Agent` calls in one turn in the shared checkout (`worktree: no`, no `isolation: "worktree"` needed; `SubagentStop` serializes disjoint host commits automatically).
- **Codex (`spawn_agent`):** launch disjoint siblings concurrently in the shared checkout via the staggered serial-launch handshake below.
- **Antigravity (`invoke_subagent`):** launch disjoint siblings in parallel with `Workspace: "branch"`.
Before dispatching slice 1, run `module-slice-proposal.mjs --prd <plan path> --root <root>` so sibling domain slices stay on per-module disjoint `writeScope` paths (default `goldfish-implementor`; reserve `goldfish-deep` for justified classes) with `dependsOn` pointing only to the foundation slice so wave 2+ executes in parallel automatically; disjoint modular slices also keep split Critic reviews faster and within context budgets.
On Codex, because `SubagentStart` carries no `tool_use_id`, launch a parallel wave via a staggered serial-launch handshake: prepare and spawn one sibling per handshake (confirming each child claims its pending dispatch before spawning the next) so all siblings execute concurrently without ambiguous-bind `EL-01` misclassifications.

Vertical-Slice-Gate (`DBG-VERTICAL-SLICE-FIRST`, aligned identically across all
runners — Claude, Codex, Antigravity): this is a technical first-slice
sequencing rule requiring the first thin vertical slice (foundation + early
shell with an executable acceptance check) to land before parallel module
fan-out. It is not a separate human PO approval gate unless the project's Spec
explicitly declares one, and creates no extra signature or confirmation detour.

Before sealing a model-bearing native dispatch packet, run the installed
`scripts/model-role-dispatch-select.mjs --repo-root <absolute-repo> --runner <current-runner> --task-route <registered-route>`.
For Antigravity append
`--host-session-id <id-from-this-session's-native-hook>`. Use the declared
`profile.<profile>.<phase>` or `duty.<duty>` route from the registered source;
the role is task-derived, never guessed from model names. `ready` selects the
exact returned `modelId`/effort. `legacy-v3` explicitly keeps the returned
`v3Route.selector` and `v3Route.effort` from the validated V3 cell. Copy both
into the native packet before sealing; never leave the model blank or inherit
the Elephant's model silently.

A missing identity, policy, observation, defective optional model-role
receipt, or derived role source yields a visible diagnostic and the exact V3
fallback, never a partial lifecycle or unapproved model. `unavailable` is
reserved for an invalid V3 source or task with no admitted V3 route; it stops
only that dispatch. Do not derive a model from its name or probe an
uninstalled runner. The selected model must enter the packet before its
digest is sealed; host alteration after sealing is not recovery. Before any
Antigravity `invoke_subagent` request including a Pipeline role, load
`references/antigravity-native-dispatch.md` regardless of Workflow or
worktree choice.

For native host-commit dispatches, select the binding from the caller being
invoked: Claude `Agent`/`Task` uses the v1 functional `agentType`; Codex
`spawn_agent` uses the v2 `nativeAgentType: "worker"` while retaining the
functional `pipeline-core:goldfish-implementor` or
`pipeline-core:goldfish-mechanic` role. Codex runs no PreToolUse hook for
`spawn_agent`, so a governed Codex Goldfish is admitted by hand first: write the
generated briefing to `scratch/<briefing>.md`, run
`node <plugin-root>/scripts/codex-native-dispatch-prepare.mjs prepare --root <repository-root> --briefing scratch/<briefing>.md`
(it performs the guard's admission and leaves no state when it refuses), then
call `spawn_agent` with exactly the arguments it prints. Insert one selected binding and one
host directive into the complete six-field Goldfish briefing. Keep unused
runner examples out of the dispatched message so hook preparation sees one
unambiguous marker.

A Codex coordinator that waits for a command it knows is slow (a test suite, a
security or analysis scan, a Verify run) starts it with a longer first yield:
pass a large `yield_time_ms` to `exec_command` (several minutes, up to the
command's own bound) so the first read returns when the command ends or the
yield runs out. It does not poll such a command every second with
`write_stdin`: each poll costs a turn and prints nothing new. After the first
yield, read the output once, say what is still running, and yield for as long
again; a short yield stays right for a command expected to finish in seconds.

A feature's implementation is incomplete until the `critic-review` skill has
dispatched a Critic review and returned a result, whether pass or documented
fail-then-fix. This applies in consuming projects. After applicable plan and
deterministic gates, the Elephant validates bounded review input, starts the
supported Critic route, monitors it, reads its result and continues authorized
disposition and repair. Ordinary Critic execution creates no Pipeline PO
gate or obligatory user terminal step. Use normal host execution permissions
when needed; actual host/security denials or unavailable execution must be
reported, never bypassed or counted as completed review. Review admission,
isolation, correction/review budgets and expressly defined PO gates still
apply.

Before close, run `security-scan.mjs` upfront before `finish-feature --one-shot` (and again after any Critic fix commit) so any pending `security-triage` findings or `mini` security escalation are resolved upfront without wasting a duplicate Verify run.

The Workflow tool and Agent tool fan-out are Elephant-only. Do not delegate
them to a fork or `general-purpose` subagent that inherits the full parent
toolset. Read `references/workflow-dispatch.md` before using either.

Choose implementation details, sequencing, bounded recovery, test fixes and
internal alternatives within the accepted scope without asking again; record
material choices and return results for acceptance. Ask only where
alternatives materially change accepted scope, criteria, priority, risk,
cost, an external or irreversible consequence, or configured decision gate.
Never turn routine uncertainty into serial PO approvals. A detail question that
falls inside an approved ADR (for example which module of an already decided cut
a function belongs to) is decided by the Elephant itself under `roles/elephant.md`
EL-12: state the reason in the dispatch record or the handover, name it in the
next status line, and ask the PO only when the question contradicts the ADR or
leaves its approved scope.

The status line after each Goldfish return and Critic round also carries the
slices done and open and a rough remaining time: quote `queue.progress` of
`slice-queue.mjs report --queue <path>` (`done`, `open`, and `estimate`, for
example `~45 min (estimate)`). The estimate is the median duration of the
feature's finished slices times the open slices; with fewer than two finished
slices there is no estimate and the line says only done and open. It is a read,
never a gate.

To read the result of the registered verify command while a feature is approved
without touching the live work tree, run the installed
`scripts/analysis-run.mjs --root <absolute-repo> [--commit <rev>] [--timeout-seconds <n>]`.
It runs that command for the commit (default HEAD) in a throwaway clone under
the git common directory and prints one JSON line with a labelled analysis
result. That result is never Verify evidence and satisfies no gate; the shell
guard admits exactly this argument shape and no other script run.

## First dispatch of an item-governed course

Register the approved plan before the first binding. `approve-plan` writes the
accepted delivery contract envelope, and the dispatch is admitted only when
`specs/<feature>/lifecycle.json` registers it (else `CAC-REGISTRATION-INVALID`):
`node <plugin-root>/scripts/register-feature-package.mjs --root <root>`. It reads the
feature and the envelope from the project authority State, writes the manifest once
(validated, never overwritten) and prints the paths to commit as `commitPaths`.
The package topology requires an `acceptance.md` and a `result.md` for an approved
feature and no design step writes them, so the command creates a missing one itself
(Pipeline-owned, `authority: false`, immutable: an acceptance pointer to the approved
Spec's path and digest that adds no criterion, and a result record that says
it was written at registration, does not track progress and is not acceptance) and registers an existing one
as found, never rewritten. It also writes the Critic review unit
`specs/<feature>/design/critic-review-unit.json` (a `design` entry, `retention:
retain`), which a Critic review of the course reads at its first review's base. A
manifest registered before that unit existed gets it through
`register-feature-package.mjs --root <root> --add-review-unit`, which adds only that
entry; commit both paths it names in one commit, before the first Critic review.
Order: commit everything in `commitPaths` first (the
manifest, any generated file, and the envelope when it is untracked), then generate
the binding below; a binding generated before that commit carries a stale candidate.
The result also names the manifest's `rigor` and its `rigorSource`
(`profile-mapping`, a judgment call from the plan's profile). It refuses with a typed
`FPR-*` code, for example `FPR-ARTIFACT-MISSING` when the plan's PRD or Spec does not
exist (the command never invents those).
After registration, do not edit any file the manifest registers (PRD, Spec,
`acceptance.md`, `result.md`, the envelope). Every item dispatch re-checks their
digests, so an edit makes the next one `CAC-REGISTRATION-INVALID` again; an
edited PRD or Spec also fails the approval binding (`CAC-SOURCE-BINDING-MISMATCH`).

To continue a course after its first Critic round (takeover of an old batch, lineage,
delta request, refusal codes), follow the section
"Continuing a Critic course after the first round (PF-94)" in `skills/critic-review/SKILL.md`.

`critic-round prepare` first stops on `commit-required` while the Verify evidence is uncommitted: commit exactly the printed `commitPaths` (typically
`full-test-suite.json`, `full-test-suite.log` and `lifecycle.json`) in one evidence-only commit with the printed commit command, then rerun the identical command.

A delta round (round 2 and later) has ONE route: `node <plugin-root>/scripts/critic-delta-round.mjs --root <root> --spec <spec> --log <evidence log>
--out <evidence file> --input <delta input json> [--candidate <ref>] [--base <ref>] [--confirm-full-round] -- <diagnostic command>`. It runs the
diagnostic, registers it, writes the delta skeleton, adds the delta request and runs the dispatch preflight, and it stops at each point where
a person must act: it prints the evidence commits and never runs them, names the invariant ids still missing (it never invents one), leaves
`coordinatorImpactConfirmed` and `impactAmbiguous` to the Coordinator, and answers `CDI-DIRTY-CANDIDATE` with the detached-checkout step. Run
the same command again after each stop; it observes what exists and resumes.

The guard creates `slice-queue.json` itself from the first productive dispatch
whose prompt opens with a generated binding carrying `itemDelivery`; without
one it refuses `SQ-DELIVERY-COURSE-ABSENT`. Generate it, never hand-write it:
`node <plugin-root>/scripts/dispatch-briefing.mjs binding --root <root> --dispatch-id <id> --item <slug> --criterion AC-<n> --agent-type <type> --model-id <model> --check <node test> --path <...>`
Its `skeleton` (or `block`) goes first in the dispatch prompt. `--criterion`
reads the consumer's signed spec as is, with no spec edit and no backlog item.
It is also the repair route for an already signed spec whose criterion uses an
admitted rendering. The criterion id is `AC-<n>` or the closed compound
`AC-E<epic>-<story>-<nn>` (three numeric segments, at most 64 characters;
`AC-E1-01` alone is not an id). A rendering is admitted only under a heading
whose text names one of these, case-insensitively and as whole words (the
`NORMATIVE_HEADING` vocabulary), at that level or any enclosing level, for
example `## 15. Acceptance criteria (EARS)`:
`Acceptance criteria`, `Acceptance requirements`, `Abnahmekriterien`,
`Akzeptanzkriterien`, `Abnahmeanforderungen`.
A plain `Requirements` heading is NOT admitted. A heading naming examples,
notes or commentary (or `Beispiele`, `Hinweise`, `Anmerkungen`, `Kommentare`),
at any enclosing level, excludes everything beneath it. The four admitted
renderings:
- a `| # | Criterion | Evidence |` table row;
- a `### <id>` heading followed by one plain paragraph;
- a single line `<k>. **<id>:** text`;
- a bullet `- **<id>:** text` (marker `-`, `+` or `*`, at column 0) whose scope is
  that line plus the directly following lines indented by two or more spaces
  or a tab (sub-bullets, wrapped text). The scope ends at a blank line, a
  heading or the next top-level item; any other adjacent line makes it refused.
The criterion text bound is that span (for a bullet: through its last indented
line). A cell that merely references an id (`| ... | AC-E1-01-04/06/09 |`), a
longer id that begins with the one asked for, or a heading that merely mentions
it is not an occurrence of that id.
Any other rendering is refused with `DBG-CRITERION-REFUSED`. A `DBG-RULESET-FALLBACK` warning is expected
where no loaded identity exists. Check contract: the host runs
`node --test <check>` (60 s) at the commit it makes, so the dispatch may author
its check; the check and every `--path` must exist in that commit, and the check
file is frozen afterwards. It must be `.test.mjs/.cjs/.js`. For a project with a
`package.json` and a vitest/TS runner, a small `.test.mjs` may spawn the
project's runner on the real test. For a project without a `package.json` yet,
the first check is a plain `node:test` file that asserts the scaffold files
exist, never a wrapper that spawns a package runner (there is none to spawn).
