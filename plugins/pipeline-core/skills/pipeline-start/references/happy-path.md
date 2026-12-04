# Happy path: onboarding ready to pushed (ordered, per runner)

Load this when a project is `ready` and the next question is "what do I run now". It is an index in lifecycle order, not a second rule file: every
step names the reference that owns the detail, and every command below was taken from that owner or from the script's own refusal text. A step
marked **no syntax documented** has no complete command line in any shipped document; run the verb without flags and read what it asks for.

Conventions. `PLUGIN` is the absolute `pluginRoot` printed by the ready preflight (`node "${PIPELINE_PLUGIN_ROOT}/scripts/<script>"`); never a repository
`plugins/pipeline-core` path in a consumer repository. `pipeline-state.mjs` reads the project directory from `CLAUDE_PROJECT_DIR`, else the current directory
(there is no `--dir` flag). "PO" means a step only the human can run. Scratch files live under `scratch/`.

Runbooks. Each path below also exists as a generated machine-readable runbook (`runbooks/<path>-path.v1.json` in the plugin, listed by
`runbooks/index.v1.json`): the start, plan, implement, critic, close and push paths, each step with its preconditions, exact command, evidence and next step.
The first call of a standard command returns a typed `runbook` field `{ path, digest, step }` naming its path's runbook and its own step (once per
session and path, always on a refusal); follow that runbook when this guide and the command's output differ: it is regenerated from the command tables.

Escalations (G20-45). The recorded onboarding consent covers every agent step up to presenting the design (hooks, onboarding commits, intake and
kickoff artifacts, the unsealed-draft bind, the review rounds, `submit-plan`, `prepare-seal`, `present-plan`); the design approval, push, release and any
human-guard override are not covered. An action the consent covers prints `requiresConfirmation: false`, `coveredBy` (record path and step) and
`escalationJustification`: when a runner's escalation review asks for a reason to run it (Codex mounts `.git` read-only, so every lifecycle write is
escalated), give that line verbatim. Without a record nothing is marked covered.

Before you put anything in front of the PO for acceptance or to try out, make sure you have seen it work yourself (PO decision 2026-11-10):
start or open it the way the PO will and look at what it really shows. Then tell the PO in one line what you saw, or plainly that you could not
see it and why. This holds for every kind of result (an app, a page, a command-line tool, a library, a document) and every hand-over, not only the acceptance question at the close. It is not a gate: only you can know what you saw.

The acceptance question of the one-shot close is asked after the candidate Verify has passed (a red or dirty Verify stops with `ONESHOT-VERIFY-RED` and the human is never asked); the stop is after writes, so do not commit what the Verify wrote: the rerun with the answer discards it and runs the Verify again. It is asked in the project's human-facing language (German or English) and names a closed list of clear yes forms (`yes, I accept`, `yes`, `ja, ich akzeptiere`, `ja`, ...) and, since PO decision 2026-11-17, plainly positive answers (`good`, `ok`, `gut`, `passt`, ...; no doubt, negation or "but"; the push signature stays the final gate); lists: `skills/close-feature/references/close-feature-detail.md` section A. Only such a form (case, commas, spaces and a closing `.` or `!` aside) is recorded through `--human-acceptance`; any other answer stops with `ONESHOT-ACCEPTANCE-NOT-YES` and records nothing. On any other answer (a bug, a change request) rerun the identical command with `--human-decline "<the human's literal answer>"`: the words are recorded (never as an acceptance), the bound Result is retired, and the close returns `declined` with the correction steps in order: commit, correction dispatch, Critic delta round, then the identical close command with the new packet. Never reopen the design for a decline (`reopen-design` refuses with a bound Result and names this route).

That paragraph is the chat mode. In signature mode (default unless `gates.human_approval`, else `gates.push_approval`, in committed `pipeline.user.yaml` proves otherwise) acceptance is a signed proof (ADR-0106, stage 1), never a sentence. The first close call, after the candidate Verify passed, stops with `ONESHOT-ACCEPTANCE-SIGNATURE-REQUIRED` and ONE step for the PO's terminal, `po-human-approval.mjs sign-intent --repo-root <root> --request <request path>`, rendered as the copy-safe block in the stop's `poCommand`; hand the PO that exact block, never re-typed or joined into one line, when they can run it at once without changing the tree until it returns. Then rerun the identical close command with `--acceptance-proof <proof path>`, optionally with `--started-note "<how you really started it and what it showed>"`. `--human-acceptance` records nothing in signature mode; a decline stays free text with `--human-decline`. Request and proof live at `specs/<feature>/evidence/acceptance-signature-{request,proof}.json`. Each other stop names its repair (`ACCEPTANCE-PROOF-STALE`: HEAD, open checks or note changed; `ACCEPTANCE-NO-TRUST-ANCHOR`: one-time `po-human-approval.mjs setup`); card, signed content and stop table: `skills/close-feature/references/close-feature-detail.md` section A.

## 1. Design

1. `pipeline-state.mjs set-feature --id <id> --plan-path <path>` (agent). Both flags are required.
2. Review receipt and design course (agent): prepare the `readiness-reviewer` briefing with `prepare-dispatch.mjs design-review --root <root> --feature <id> --prd <prd> --spec <spec> [--previous <receipt>]` (admitted in `draft` without an override; auto-fills `Ruleset-SHA`, never call `dispatch-briefing.mjs binding` in `draft`), then dispatch the read-only `pipeline-core:readiness-reviewer`, not the Critic; on Claude write its
   returned text as the report with `design-review-receipt.mjs export-report --repo <root> --out <report>` (the host-observed reviewer model,
   D247); then `design-review-receipt.mjs create` with `--repo --feature --report --prd --spec --out`. Owner: `references/design-course.md`.
   Never write a receipt or a report of the review by hand.
   Before the design is promoted, call the `architecture-decision` skill once for each of the design's decisions to record (title, trigger and ADR path in the module
   `adrReferences`); the readiness review asks about a missing one and the close readback lists which named paths exist. Neither blocks.
   Before the design review, `create-adr.mjs --root <root> --from-design` creates one proposal for every module `adrReferences` path with no draft and no accepted record yet (titles from the slugs; `submit-plan` prints the same list as a notice).
   A decision the PO must accept with this design is a proposal first: `create-adr.mjs --root <root> --slug <slug> --title <title>` writes it (`--refresh` after a Markdown edit), then
   `bind-adr-proposals.mjs --root <root> --feature <id> --carrier <design.md> --selection <po-selection.json> --draft <slug>` binds it into the carrier and prints every companion path the receipt must carry. Run both before the receipt.
3. `pipeline-state.mjs submit-plan --by <name> --profile <epic|feature|mini>` (agent). A blocked planning fitness names its blocking classes; a class 9
   (profile drift) block is a repository state and names the adoption renewal.
   **The design review (step 2) comes before this step (C75 G, GW-12):** for an `epic` or `feature`, `submit-plan` refuses `PLAN-SUBMIT-REVIEW-MISSING` while no
   receipt of the feature exists over the current PRD and Spec, and `PLAN-SUBMIT-REVIEW-STALE` (naming the next round and `--previous`) while only older receipts
   exist; after the last policy round it admits the plan. The repair is the review command, an agent step; a PRD or Spec edit after `submit-plan` is refused until `cancel-submitted-plan`.
   **PRD release scope (every profile but `mini`, EL-19): the design package is an unsealed DRAFT** (`inspect` -> `sealSituation.situation` is `draft`); onboarding
   binds no digest, so the PRD and the Spec stay editable until the approval. Review it, then step 3b. A `mini` package binds the digests as before.
3b. `pipeline-state.mjs prepare-seal [--review-receipt <repo-relative-json>]` (agent, draft packages only; after step 3 and again after any edit of the PRD, the Spec or
   the design input). It writes `scratch/seal-plan.json`, never State, and replaces a damaged plan file. `inspect` -> `sealSituation`
   names the next command in every state (`none`, `draft`, `bound-unapproved`, `sealed`).
4. `pipeline-state.mjs present-plan --by <name> [--review-receipt <repo-relative-json>]` (agent). Needs the exact current submission from step 3 and, for a draft, the prepared seal plan (step 3b):
   present the plan to the PO; its digest is part of what the one signature covers. Pass every receipt of the review chain, initial first; while the last one is `open-findings` and a delta round is left it refuses (`PLAN-DESIGN-REVIEW-OPEN`) until a delta round passes; the review is one full round and at most two delta rounds, and after round 3 the open findings go to the PO's signature (C30-6). This step and `set-phase implementation` also check the scanners the close will need: in a critical calibration a missing one is refused with its install guidance or the named exception route, otherwise a notice prints; ask the PO to install it now, while nothing waits on it. The first preflight output carries them in `environmentReadiness` once the manifest enables scanners.
   `present-plan` checks the tracked tree against the PRD's PROPOSED design block with the real boundary rules and refuses with `ARCHITECTURE-BOUNDARY-PREVIEW-REFUSED`; preview it read-only first with `architecture-boundary-check.mjs --root <root> --preview-prd <repo-relative PRD path>` and fix the PRD, not the code, when it names a finding the design should have allowed (line bound: the project's, default 1000; `references/design-course.md`). `present-plan` also prints one advisory `Design size:` line (`design-size-budget.mjs`); it never refuses.
5. `pipeline-state.mjs approve-plan` (PO ceremony): in `signature` mode the flag `--by` is forbidden; in `chat` mode the PO's explicit actor name is
   required. It needs a bootstrap acknowledgement receipt and a prior `present-plan` for this exact submission. **No further syntax documented**: follow
   the action `pipeline-state.mjs inspect` returns. Whenever you wait for a PO signature (this one, a push, a residual acceptance), the
   same message gives the PO the exact signing command, relayed verbatim from the tool output that printed it; never announce that you
   wait for a signature without it. Order: first write the signing command into your visible message text, then start the wait in the
   same turn; a refused wait is reissued unchanged at once (`push-approval.md`). **For a draft package this one signature is the seal:** the approval writes the PRD and Spec digests into the State in the
   same transaction. A project bound before this change (`bound-unapproved`) stays locked until its approval; `pipeline-state.mjs reopen-design --by <name>` is executable in
   every state (it voids a prepared seal plan, unlocks a bound package, releases a sealed one) and is named as the exit by the refusals about a draft or bound package.
   It is the PO's own step in the PO's own terminal: the guard refuses it from an agent (`PO-REOPEN-HUMAN-ONLY`) and admits only the preview `reopen-design --by <name> --dry-run`. A correction of the approved Spec during implementation needs no reopen: it is a Spec addendum with one PO approval (ADR-0095).
6. `register-feature-package.mjs --root <root>` (agent). It prints `commitPaths`: commit them BEFORE the binding is generated. After registration do not edit
   the PRD, Spec, `acceptance.md`, `result.md` or the envelope. Owner: `references/implementation-continuation.md`.
   When the push gate is configured `approval: required`, also run `pipeline-state.mjs materialize-push-threat-model` now (agent, no flags; it refuses
   if the file exists) and commit `project/push-threat-model.md` with the draft commit: created at the Close it would move the candidate after Critic and Verify (finding D4a). The `register-feature-package.mjs` result carries `pushThreatModel`: `present: false`
   names the command. This is enforced: while the push approval is active, `pipeline-state.mjs submit-plan`, `push-prepare.mjs` and the feature close
   (`feature-close-prepared`) refuse with `PUSH-THREAT-MODEL-MISSING`, `-EMPTY` or `-INVALID` (no markdown heading) and print the repair command and commit rule.
7. Greenfield only: `pipeline-state.mjs materialize-architecture` (agent, no flags, no PO step). The approved PRD's architecture design block carries the
   scoped disposition; this writes the map, fitness model and baseline. Never take the `architecture-adoption.mjs prepare`/`apply` route in a greenfield
   repository (owner: `references/architecture-orientation.md`).
8. `pipeline-state.mjs set-phase --phase implementation` (agent). Source files stay out of the draft commit until then.

## 2. Implementation (one dispatch per task, from the template)

**One command:** once the package names its model from step 1, `prepare-dispatch.mjs goldfish --root <root> --package <package.json> [--no-goldfish-running]` probes it, builds the briefing, runs the Codex preparation where the runner needs it, and prints the exact next call in `next`. Pass `--no-goldfish-running` only when no Goldfish is running: then a pending registry heal runs once; otherwise the heal command comes back in `beforeDispatch`. The steps below are the fallback; `prepare-dispatch.mjs --help` lists every flag.

1. Select the model route: `model-role-dispatch-select.mjs --repo-root <absolute-repo> --runner <claude|codex|antigravity> --task-route <registered-route>` (a Goldfish implementation uses `duty.implement`, deep work `duty.deep`; a refusal lists all routes);
   Antigravity adds `--host-session-id <id from this session's native hook>`.
2. Generate the binding: `dispatch-briefing.mjs binding --root <root> --dispatch-id <id> --item <slug> --criterion AC-<n> --agent-type <type> --model-id <model> --check <node test> --path <...>`
   and put its `skeleton` (or `block`) first in the briefing filled from `templates/prompts/goldfish-task.md`. A directory in `--path` ends with `/`.
   Cut the dispatches along the modules of the design (`architecture/fitness-model.json`): one per module, its `ownedPaths` as the `--path` scope, so the
   write scopes are disjoint and the dispatches can run in parallel. A single-module design leaves no parallel slice; take that back to the design
   (the readiness question about decomposition), never split one module by file.
   `module-slice-proposal.mjs --prd <plan path>` prints that cut read-only: the waves, `serialDepth` and `criticalPath`, the modules it bundles into one slice
   because their owned paths overlap, and the `slice-queue.mjs add` arguments; it writes no queue. Slices that write the same file are one slice. Read `serialDepth`
   here or from `slice-queue.mjs wave` before the first dispatch; the cap is 3. A real provider-before-consumer order deeper than 3 needs the PO's chat approval of exactly that plan and depth: after the PO confirmed it, run `slice-queue.mjs approve-serial-depth --plan-sha256 <digest> --depth <n> --po-confirmed-in-chat` (bound to plan and depth); `--max-serial-depth` alone lifts nothing.
   One definition on both sides (C75 G, R-23): the queue and the proposal count the longest `dependsOn` chain over the slices that are not done or cancelled
   (`serialDepthDefinition`); after a slice is delivered, `module-slice-proposal.mjs --done <module ids>` leaves it out the same way.
   An early shell (C75 G, R-19; no own PO gate): the plan should reach a thin end-to-end path (a shell plus one module, reload, one error state, its own automatic
   acceptance test) right after the foundation. The proposal prints `earlyShell`; `ok: false` names the shell slice and the slices before it as a notice with its repair, never a refusal.
   `dispatch-briefing.mjs build` and `probe` enforce it: a package that names `module` and `modulePlan` (the PRD with the design) takes its write scope from
   the module (the exact files its owned paths hold now, warning `DBG-MODULE-SCOPE-DERIVED`), is refused with `DBG-MODULE-SCOPE-CROSSES` when a declared path
   reaches another module, and with `DBG-MODULE-NOT-RUNNABLE` while a module it depends on has no accepted result.
   Its package `id` is the module's slice id from the proposal (`slice-<module>`; a further attempt: `slice-<module>-r2`, `-r3`, ...); the waves track a
   module by this id only, so any other id is refused with `DBG-MODULE-SLICE-ID`.
   A documentation-only module (every owned path a document: `docs/` or `.md`, `.mdx`, `.txt`, `.rst`, `.adoc`) names `document:<owned path>` as its check (package `check`, `--check`); the host verifies the delivery changed it. A code module keeps a test it owns or `command:<id>`.
3. Dispatch by runner:
   - **Claude**: `Agent` / `Task` with the functional `agentType`.
   - **Codex**: Codex runs no PreToolUse hook for `spawn_agent`, so the governed admission is run by hand first. Write the briefing (`dispatch-briefing.mjs build --package <package.json> --out scratch/<briefing>.md`),
     run `codex-native-dispatch-prepare.mjs prepare --root <repository-root> --briefing scratch/<briefing>.md` (the guard's admission; a refusal leaves no state), and only after exit 0 and `status: "prepared"` call `spawn_agent` with exactly the printed `spawn_agent.agent_type` (`worker`) and `spawn_agent.message`, keeping the
     `pipeline-core:goldfish-implementor` (or `-mechanic`) role, within the printed `bindWindowSeconds`. Preparing the same briefing again is safe. A `worker` started without a prepared dispatch gets a SubagentStart notice that its work will not be integrated. Wait with `wait_agent` and `timeout_ms: 300000`: shorter polls cost a turn each. After the child returns, run exactly the `hostCommitWaitCommand` the prepare answer carries (it waits for the host commit); do not compose it yourself.
   - **Antigravity**: `antigravity-native-dispatch-prepare.mjs prepare --root <repository-root> --request <native-dispatch-request.json>`; after exit 0 and
     `status: "prepared"` call `invoke_subagent` with the returned `invocation` fields unchanged (flat arguments, one child per call). No native implementation consent exists: read
     `references/antigravity-native-dispatch.md` first and ask the PO when the route returns no authored commit.
4. Commit what the dispatch produced under its runner's host-commit rules; never hand-build a record the writer refuses (the refusal names its repair).
   On Claude a background Goldfish is committed at its SubagentStop; its hand-back message can arrive before that commit, and the "Agent finished"
   task-notification starts no turn: run the exact `wait-host-commit.mjs` command from the launch notice in that same turn (again on `still-waiting`), dispatch the next ready slice from its answer (after a compaction, `--help` names what replaces the launch time).
   While ready slices remain, never end a turn with a status report or to wait for the pipeline to commit; a turn ending there waits for the PO.
5. After the last slice and before the project's Verify, where the project has an architecture model: `architecture-fitness.mjs --root <root> --check` and `architecture-boundary-check.mjs --root <root> --json` (both read-only). Fix a violation before the Critic reads the candidate. `architecture-boundary-check.mjs` reads the whole tracked tree; `architecture-fitness.mjs` judges one `--mode candidate|pre-close|push|ci` (default `candidate`), with `--diff <path>...` only the change, and `--qualify --commit <full candidate commit>` binds it to the candidate.
6. A built product with a screen gets a browser check (C68, `docs/adr/draft-a-write-free-browser-verifier-role.md`): dispatch ONE `pipeline-core:browser-verifier` from `templates/prompts/browser-verifier.md` (paths only; its one write is the `Report path:` under `evidence/`). It adds no PO gate and does not replace the Critic. Without a headless browser (`node <plugin-root>/scripts/browser-evidence-preflight.mjs`) the check is typed UNAVAILABLE, never passed. A red report is a Verify finding. Antigravity: `references/antigravity-native-dispatch.md`.

## 3. Critic

**One command:** `prepare-dispatch.mjs critic --root <root> --spec <spec> --base <ref> --candidate <full commit id> [--guardrail <path>]... [--evidence <path>]... [--label <name> -- <command> <args>]` runs steps 0 and 1 and writes the admit request. With `--label` it stops once with `commit-required`: commit exactly its `commitPaths` in one evidence-only commit and run the identical command again. Its `next` names the placeholders only you can fill and the admit command. A refusal keeps the failed step's own code and repair. The steps below are the fallback; `prepare-dispatch.mjs --help` lists every flag.

0. Collect the evidence the Critic reads, once per check, while the candidate is fixed: `critic-diagnostic-evidence.mjs --root <root> --spec <spec> --log specs/<feature>/evidence/<name>.log --out specs/<feature>/evidence/<name>.json [--candidate <ref>] -- <command> <args>`,
   then `register-feature-package.mjs --root <root> --add-diagnostic-evidence <path>` BEFORE committing (registration reads the working tree), then one evidence-only commit of artifact, log and manifest. The preflight in step 1 then takes `--registration-commit <that commit>`.
1. `critic-dispatch-preflight.mjs` immediately before every Critic spawn, against the fixed base and candidate (`--base <ref> --candidate <ref>`, not `--range`;
   `--task-id` on every later round). Dispatch only on `pipeline.critic-dispatch-preflight.v1` = `packet-ready`. It has no `--help`; its argument refusal
   (`CDP-ARGUMENT`) names the complete flag set, each with a value. A first round needs `--root`, `--base`,
   `--candidate`, `--spec`, `--guardrail` and `--evidence` (repository-relative paths for the last three); the refusal chain names the next missing input.
2. `session-critic-finalizer.mjs admit --root "$PWD" --request scratch/session-critic-finalization-request.json`, then dispatch one fresh read-only Critic
   (Antigravity: no external process; refs-only packets per `references/antigravity-native-dispatch.md`).
   Codex: both projected Critic roles, `critic` and `critic-high-risk` (from the `critic_high_risk` duty), carry a read-only sandbox a host may not be able to run. Run the preflight once (no model call): `node <plugin-root>/scripts/codex-sandbox-preflight.mjs --run --kind intermediate --codex <absolute codex path> --receipt <absolute path of a new file under scratch/>`. Then `node <plugin-root>/scripts/codex-critic-launch-route.mjs --role critic --receipt <that path>` (`--role critic-high-risk` for a higher effort; the receipt is optional; it always exits 0) prints one JSON object. Call `spawn_agent` with exactly the `agentType` it prints: the role itself (sandboxed) or `default`. With `default`, set the model and `reasoning_effort` on the call, record the round as `caller-authored-fallback` (no separate acknowledgement: the acceptance signature covers it) and name it in your final message as protected by instruction only. A sandboxed Critic that still fails on `EPERM` at run time is launched once more through `default`, labelled the same.
3. `session-critic-finalizer.mjs finalize --root "$PWD" --request scratch/session-critic-finalization-request.json`. The close later exports each round's verdict into the feature by itself; `... export --root "$PWD" --request scratch/session-critic-export-request.json` is only for publishing fuller notes.
   `finalize --help` prints the closed request keys. A split review: `critic-split-merge.mjs --root <root> --packet <packetId>` once every child returned, before `finalize`.
   A round with no blocker or major finding, a consistent trajectory and no briefing violation has passed, whatever the Critic set for `pass`. Its minors stay open and need no further round; name them in your report.
4. Findings: `register-feature-package.mjs --root <root> --add-review-lineage --packet <packetId>` or `--add-delta-request <input.json>`; every later round reuses the first `taskId`.
   After fixing findings: `critic-correction-input-bindings.mjs derive --root <root> --base <commit> --head <commit> --out scratch/<file>` gives the file a delta preflight names with `--correction-input-bindings`.
5. Recovery only: a stale or conflicting round is read with `session-critic-finalizer.mjs inspect-course-takeover` and retired with `supersede-course-takeover` (nothing is deleted); several units reviewed in one round: `register-batch`. All three take `--root` and `--request`.

## 4. Close

Owner: `skills/close-feature/SKILL.md`. **The normal entry on every runner is one command, after the Critic passed and its packet is consumed, on a clean tree:**

`finish-feature.mjs --one-shot --by <name> --architecture-impact <impact> [--root <root>] [--critic-packet-id <32-hex>] [--resume-lifecycle-id <id>]`

It collects the close evidence itself, in this order: candidate Verify bound to the Critic packet, its registration, the package moves to `verifying` and `completed`, the audit request, the Continuity Result bootstrap where the feature needs one, and the coordinator phases. At most two signatures close a feature, acceptance and push (C68, `docs/adr/draft-two-signatures-at-the-end.md`): a `caller-authored-fallback` Critic round needs no signature of its own; the acceptance request names it, and a mismatch stops with `CLOSE-CRITIC-DISPOSITION-NOT-ACCEPTED` (rerun the identical command). An older recorded acknowledgement still counts. It asks the acceptance question after the Verify passed, prints the one commit it needs, and every stop names its code and rerun command. The Critic addenda of the dispatch records are its job too: do not build them ahead (a `CRITIC-COVERAGE-PENDING` notice asks for nothing yet); it writes them and stops once with `CLOSE-CRITIC-ADDENDA-WRITTEN` and the commit. A rerun after a commit qualifies the new HEAD again.

When the PRD's optional "User documentation" section names documents (ADR-0105), run `pipeline-core:reader-review` once on them before this command; resolve its findings or name them in your report. It is no gate: the close neither waits for nor reads it; a PRD without the section needs nothing.

The single steps below are what it runs, for a recovery or when a stop names one. The coordinator returns the exact argv for each step; run it as returned, never rebuilt from prose.

1. Package side: `verify-evidence-producer.mjs --mode candidate --out specs/<feature>/evidence/<name>.json`, `register-feature-package.mjs --root <root> --add-verify-evidence <path>`,
   then `pipeline-state.mjs feature-package-plan` / `feature-package-apply` with `--next-state verifying`, then `--next-state completed` (one step at a time).
2. `close-coordinator.mjs plan-start --root <root> --lifecycle <id> --actor <name> --close-intent durable-stop`, apply the returned action, then
   `plan-transition` / `apply-transition` through `checkpointed`, `feature-close-prepared`, `tracked-close-finalized`, `candidate-frozen`, `final-verify-green`,
   `cleanup-complete` and `closed-local`. The shapes: `plan-transition --root <repository-root> --lifecycle <id> --actor <name> --phase <phase> [phase evidence options]`, then
   `apply-transition` with the same arguments plus `--plan-sha256 <sha256 of the plan> --activate`; `close-coordinator.mjs next <phase>` prints what a phase needs. Cleanup receipt, before `closed-local`: `close-coordinator.mjs write-cleanup-receipt --root <repository-root> --lifecycle <id>`.
   `close-coordinator.mjs drive --root <root> --lifecycle <id> --actor <name> [--apply]` names the phase, the missing input and the remaining chain; with `--apply` it applies one step and writes the cleanup receipt itself. It stops before every human-gate phase.
3. `pipeline-state.mjs close-feature --by "<name>" --architecture-impact "<value>" --coordinator-lifecycle "<id>" --coordinator-sha256 "<sha>"` (+ `--continuity-close-request` if the returned argv has it).
4. Telemetry row: `usage-ledger.mjs` on Claude; on Antigravity `usage-ledger.mjs --row <label> --antigravity-transcript <file>` and on Codex `usage-ledger.mjs --row <label> --codex-rollout <file>` give a token row plus an estimated dollar half from list prices (labelled), always printed as "approx" with the price table's date.

## 5. Push

Owner: `docs/push-release-flow.md`.

1. `push-init.mjs --root <repo> --by <name> --remote <remote> --destination refs/heads/<branch>`: stops at the signature and prints the line for the PO.
2. PO terminal: `po-human-approval.mjs authorize-critical ... --kind push --subject-sha256 <hash> --expires-at <ISO-8601>` (the PO types the passphrase). In `chat` mode there is no proof file.
3. `pipeline-state.mjs approve-push --by <name> --remote <remote> --destination refs/heads/<branch>` with the proof flags in signature mode.
4. `git push <remote> <branch>:refs/heads/<branch>` (full refspec; never force). A stop at the runner's own prompt is the runner's gate, not a Pipeline refusal.

## 6. Release (a consumer project: one version tag, the last step)

Owner: `docs/push-release-flow.md`, section "Releasing a consumer project". A consumer's release is the annotated tag `v<VERSION>` on the closed, pushed feature.

1. Before the Critic round, with the feature: `RELEASE-NOTES.md` gets a `## v<VERSION>` entry (closed feature id, title, acceptance criteria met). `VERSION` is tracked (onboarding creates it as `0.1.0`; an older project: `release-preflight-cli.mjs --init-version --root <repo>`, then commit).
2. `node "${PIPELINE_PLUGIN_ROOT}/scripts/release-preflight-cli.mjs" --root <repo> --base <registered base commit> --lifecycle specs/<feature>/lifecycle.json`. It stops at the first missing step and prints the repair command; in `signature` mode it prints the PO's exact signing command (`RPC-CONSUMER-PO-APPROVAL`), in `chat` mode the run records the approval. This is the one release approval of the whole path.
3. Its `nextActions`: `git tag -a v<VERSION> -m "version tag" <commit>`, then `git push <remote> refs/tags/v<VERSION>` (the push guard admits exactly that tag).

## What differs per runner (only rows with a source)

| Topic | Claude | Codex | Antigravity |
| --- | --- | --- | --- |
| Dispatch carrier | `Agent` / `Task`, functional `agentType` | `spawn_agent`, `nativeAgentType: "worker"`, after `codex-native-dispatch-prepare.mjs`; after the child returns the Codex Elephant runs exactly the answer's `hostCommitWaitCommand` | `invoke_subagent` (flat args); read-only roles after `antigravity-native-dispatch-prepare.mjs`, Goldfish roles from the generated briefing, no consent |
| Mechanic and deep tiers | available | see `config/runner-profiles-v3.json` | `unavailable` there |
| Tool budget | per-agent counter; a grant raises it | nothing counts it (the briefing says so) | nothing counts it (the briefing says so) |
| Dispatch record model | host-observed | declared, labelled unobserved | see `references/antigravity-native-dispatch.md` |
| Model exception | a PO-recorded, expiring exception admits one model outside the routing | not applicable (no tool-layer model parameter to admit) | not applicable (the native alias list is fixed) |
| Own session descriptor at close | derived for Claude | derived for the closing runner | derived for the closing runner |
| Close entry | `finish-feature.mjs --one-shot` | `finish-feature.mjs --one-shot` | `finish-feature.mjs --one-shot` |
| Telemetry row at close | `usage-ledger.mjs` | token row plus an estimated dollar half from list prices (labelled): `usage-ledger.mjs --row <label> --codex-rollout <file>` | token row plus an estimated dollar half from list prices (labelled): `usage-ledger.mjs --row <label> --antigravity-transcript <file> [--model <name>]` |
| Push second gate | host classifier (settings entry) | runner prompt, not measured | runner prompt, not measured |
| Signing preparation | the agent runs every preparation step; only the sign-off is the PO's | the agent runs every preparation step; only the sign-off is the PO's | the agent runs every preparation step; only the sign-off is the PO's |
| Observation boundary | tool-level only (main session and dispatched subagent share one hook; admitted `node` scripts can still read outside the repo); not covered: unhooked native reads, plugin scripts reading own inputs, or OS boundaries (use a container/dedicated user/read-only mounts if needed) | tool-level only where the guard runs; spawned worker scripts outside the repo are unmeasured; not covered: unhooked native reads, plugin scripts reading own inputs, or OS boundaries (OS encapsulation recommended, not built) | tool-level only on calls admitted by prepare; `node` reads outside the repo are unmeasured; not covered: unhooked native reads, plugin scripts reading own inputs, or OS boundaries (OS encapsulation recommended, not built) |

Observation boundary, in one line: enforced: the tool-call guard; not enforced: process-level reads, unhooked native reads, OS isolation; a consumer's observationGovernance `not-applicable` means no mechanism is installed there.

A missing row: ask the PO, never assume. Machine-readable source: `runner-capabilities.mjs --runner <claude|codex|antigravity>`.

## Gaps this guide does not close

- `approve-plan` is a PO ceremony with no documented line; follow `inspect`'s action. The `critic-dispatch-preflight.mjs` flags and the `plan-transition` shape come from the scripts' own usage; per-phase evidence options: what `close-coordinator.mjs next <phase>` prints.
- `--architecture-impact` value lists differ between the close-feature skill and the Antigravity close reference; use what the returned argv or `--help` prints.