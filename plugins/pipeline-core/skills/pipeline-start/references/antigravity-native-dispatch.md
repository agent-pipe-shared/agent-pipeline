# Native Antigravity dispatch preparation

Load this reference before an Elephant or other authorized dispatcher builds
an Antigravity `invoke_subagent` call whose complete `Subagents` array includes
a Pipeline role. It is a preparation and admission route, not a launcher: this
step does not start an `agy` process, execute a model, add approval, or replace
the existing Workflow/worktree route.

## Which route a role takes on Antigravity

| Role | Route | Notes |
|---|---|---|
| `critic`, `readiness-reviewer`, `plan-verifier`, `consult-advisor` (read-only) | this reference: prepare, then native `invoke_subagent` | Name the shipped Pipeline role as the `TypeName`. A runner-native type such as `research` is not a Pipeline role and is refused (`DISPATCH-WRITE-CARRIER-REQUIRED`): it carries no read-only guarantee. |
| `browser-verifier` (write-free; its one write is its report under the `Report path:` its briefing names, under `evidence/`) | this reference: prepare, then native `invoke_subagent`, `Model` = the configured `read` duty tier (`"flash"` by default) | The Verify-phase browser check. Build the briefing from `templates/prompts/browser-verifier.md` (paths only). The runner's own `browser` subagent is not a Pipeline role and is refused (`DISPATCH-WRITE-CARRIER-REQUIRED`); name `browser-verifier` instead. A host with no headless browser returns the check as typed UNAVAILABLE, never as passed. |
| `goldfish-implementor`, `goldfish-mechanic`, `goldfish-deep` | native `invoke_subagent`, admitted like a Claude `Agent` call: no prepare step, no PO consent, no signature (see "Native Goldfish dispatch") | `scripts/elephant-implementation-dispatch.mjs` (below) is the Codex-to-Antigravity route and is no longer the Antigravity-hosted Elephant's way to implement. |

`dispatch-briefing.mjs build|probe --runner antigravity` builds the Goldfish briefing (the model id is a native alias, `flash_lite`, `flash`
or `pro`, of the registry route; a Gemini model id is refused there). A read-only role is also described by a
`pipeline.role-dispatch-request.v1` packet (`transport: "antigravity"`, `resultDestination: { kind: "return" }`) for the prepare step
below; a code-writing Goldfish takes its provider, model and scope from the generated briefing and the registry route alone.

The runner view marks every shipped Pipeline agent subagent-only: besides the `model:` and `tools:` rewrites it writes `mainAgent: false`, `subagent: true`, `commandExecutionPolicy: sandbox` and `inheritCustomizations: true` before the closing frontmatter line (the Claude source files are unchanged; a source that already carries one of the four keys is refused `AGV-AGENT-KEY-CONFLICT`). So `agy --agent <name>` and `/agents` must not offer a role agent as the main session agent, which stays the Elephant, while `invoke_subagent` still starts it. `inheritMcp` is not set (open PO question). Open, an attended PO step: a real `invoke_subagent` per role on runner 1.5.10 and whether `mainAgent: false` changes what `agy agents` lists are not provable here.

### Native Goldfish dispatch (measured, candidate 20 G20-8 B)

Measured shape of the host tool (`w252-agy-native-subagent-measurement.md`): `invoke_subagent` takes FLAT arguments, `TypeName`, `Role`
and `Prompt` required, `Model` one of `inherit|flash_lite|flash|pro`, `Workspace` one of `inherit|branch|share`; there is no `Subagents`
array. In a hook payload the arguments may be JSON-string-encoded (`Model` arrives as the string `"flash"` with its quotes); the guard
decodes one level. Build the call from the briefing the generator produced (`dispatch-briefing.mjs build --runner antigravity`, a native
alias as the model id) and set `Model` to `flash` for the three Goldfish roles (a Critic dispatch passes no `Model`).

**`TypeName` is the BARE role name** (`goldfish-implementor`, `goldfish-mechanic`, `goldfish-deep`, `critic`,
`readiness-reviewer`, ...), never `pipeline-core:...`: the host refuses a colon in an agent name ("must start with a letter or
digit and contain only letters, digits, '_', '-', and '.'", measured live 2026-11-07). The guard admits the bare names on this
transport only. Do not `define_subagent` a Pipeline role yourself; `dispatch-briefing.mjs build` accepts either spelling.

- **Admission** is the one Claude uses: the generated briefing route, the selected model and the write-capable carrier are judged by
  `guard-dispatch`. There is no per-dispatch PO consent and no signature, and no prepare step for these three roles (the prepared
  one-shot artifact stays the route of the read-only roles above).
- **Parent binding.** Every child hook call carries its own `conversationId` and no parent field. The host writes
  `<brain root>/<parentConversationId>/.system_generated/subagents/<childConversationId>.json`
  (`{conversationId, subagentDescriptor{typeName, role}, state, spawnStepIndex, workspaceUris}`); the brain root is the parent directory
  of the payload's `artifactDirectoryPath`. A child is bound when exactly one parent directory holds a descriptor named after it
  (`lib/agy-native-goldfish.mjs`). The guard refuses agent writes under the Antigravity brain and config directories
  (`AGY-NATIVE-BRAIN-WRITE`).
- **Model (measured M4c/M10, G20-43).** The alias exists only in the parent call and does NOT select a model on the host: `flash` AND `pro`
  both resolved to `gemini-3.8-flash-tiered` (the child's hook payload `modelName`), and a child launched WITHOUT a Model inherits the main
  session's model (`gemini-4-argon-medium` measured). Routing (PO 2026-11-21, Gemini 4): `goldfish-implementor` = `gemini-4-hydrogen-high`
  (effort high), `goldfish-deep` = `gemini-4-neon-high`, `goldfish-mechanic` = `gemini-4-hydrogen-low` (`read` = `gemini-4-hydrogen-medium`,
  `readiness` / `test_author` = `gemini-4-neon-high`, design / `advisory` = `gemini-4-carbon-high`), with the three Goldfish roles dispatched
  with `Model: "flash"` (Gemini 4 `neon`/`hydrogen` match `flash` and `carbon`/`argon` match `pro` in `tierOf`, including `-tiered-*` host
  variants); `critic` is dispatched with NO `Model` parameter (an explicit alias on a Critic is refused by `guard-dispatch` with the repair "omit Model") so Antigravity applies `agents/critic.md`'s runner-view `model: pro` override (`AGY_RUNNER_AGENT_MODEL_OVERRIDES`, resolving to the host's `pro` tier rather than the Elephant's session model).
  The guard compares the child's `modelName` with the registry's Antigravity cell for its duty and RECORDS the result (`modelCheck` in the
  verdict) with one stderr notice line (`agy-native-child-model-mismatch`) on a mismatch; it never denies for a model mismatch.
- **Isolation (measured, M4b).** A code-writing child is dispatched with `Workspace: "branch"` (every other value, absent included, is
  refused: `AGY-NATIVE-WORKSPACE-NOT-ISOLATED`). The host then creates a real git worktree of the project below
  `<home>/.gemini/antigravity-cli/worktrees/<parentConversationId>/subagent-<...>` on a new branch of the same name, cut from the parent's
  COMMITTED HEAD: uncommitted parent changes are not in it, so a parent tree with uncommitted tracked changes is refused before dispatch
  (`AGY-NATIVE-WORKTREE-UNCOMMITTED`, repair: commit first; untracked files are not checked, but the child sees none of them). Several code
  writers may run in parallel, in one call or several; there is no one-per-call and no alive-count rule, because a finished child's descriptor
  stays `SUBAGENT_STATE_ALIVE`. Read-only roles are unaffected.
- **When the host refuses `Workspace: "branch"` (measured, greenfield 2026-11-08).** Onboarding normally prevents this with its restart stop right after it creates the repository. The message says the language server did not detect a
  repository: the folder became a git repository after this Antigravity session started, and the host keeps that view for the session. Do not
  retry the same call and do not write the slice yourself, which is not a sanctioned route. Ask the PO once to restart Antigravity on this folder,
  run the bootstrap, and dispatch again; the project state is on disk and nothing is lost.
- **Governance of a branch child.** Its hook payload names the worktree first in `workspacePaths` and the project second. The guard resolves a
  worktree that the project repository lists (`git worktree list`) to that repository and governs the call with the project's governance, with
  every worktree path judged at the same relative path in the project; a worktree-shaped directory the repository does not list is refused
  (`AGY-NATIVE-WORKTREE-UNREGISTERED`). A child's file writes and shell working directory are confined to its own worktree
  (`AGY-NATIVE-CHILD-WRITE-OUTSIDE-WORKTREE`); only `brain/`, `config/`, `.system_generated/` and credentials of the host stay unwritable
  (`AGY-NATIVE-BRAIN-WRITE`), not the `worktrees/` directory.
- **Integration (the Elephant's take-over).** The child's commit lands at once in the shared object database on its branch; nothing is merged,
  copied or patched back, and the parent only receives the child's text message. After the child reported, run `scripts/agy-native-integrate.mjs
  plan --root <root> --branch <the child's branch> --allowed-path <briefed path>...` (read-only; `git worktree list` names the branch), then the
  same command as `apply` with the `--expect-sha256` digest it printed. `apply` writes the branch's net change into the working tree,
  uncommitted and unstaged; it refuses a path outside the briefed scope, a path with local changes and a change that no longer applies. The
  commit is then the existing recovery route (`scripts/goldfish-host-commit-recover.mjs plan|apply`). When `plan` reports
  `replayAuthorship.eligible` (either `fastForward.eligible` for the first branch cut from HEAD, or `mode: "rebased-commits"` for sibling
  parallel branches whose commits carry `Dispatch: <id> (goldfish)` and `AI-Assisted: true` and apply cleanly onto HEAD), run
  `replayAuthorship.next` (`apply ... --keep-authorship <id>`): it lands every branch of the wave with the child's own commit metadata
  and authorship (ADR-0099, C34-AUD), and its `next` names the attested record over the landed commits. Only when `replayAuthorship.eligible`
  is `false` does a branch take the one-call fallback route that `plan`'s `next` prints: `apply ... --commit-dispatch-id <briefed id> --briefing
  <generated briefing file> --handback <file holding the child's hand-back text>`, which commits with `Commit-Act: orchestrator` and records
  the fallback reason in the dispatch record (`applyOnly` in the plan is the plain take-over without a commit). **Worktree cleanup (mandatory after landing or discard):** once the child's work is committed on HEAD (or explicitly discarded), immediately call `manage_subagents(Action: "kill", ConversationIds: ["<childId>"])` so Antigravity deletes the child's `Workspace: "branch"` worktree while preserving its logs and artifacts; never delete worktree directories manually with `rm -rf` and never leave finished branch subagents alive across slices. Clean registered Antigravity worktrees idle for more than 24 hours are also retired automatically by `pipeline-start-preflight` (`runBootstrapWorktreeSweep`). **Temporary clone hygiene rule:** throwaway staging, rehearsal, or verification clones (under `scratch/clones/` or `<home>/fvc/`) are caches only — remove each clone immediately after its patch is exported/committed or its verification run is green (keep a red verify clone only for diagnosis; stale clones older than 24 hours are swept automatically). To see what the child committed, stay in the project root: `git log <the child's branch>` and `git show
  <the child's branch>` read the shared object database, so no `git -C <worktree>` is needed. The tool budget is field 6 of the generated
  briefing and `guard-dispatch` reads it from there; nothing else is passed on the call. Neither step needs a look into the guard sources.
- **Landing a wave of finished branches.** For several finished members the landing route is `scripts/land-wave.mjs plan --root <root> --wave
  scratch/<manifest>.json` (a `pipeline.land-wave-manifest.v1` file, members in landing order, each with its briefing, optional hand-back and
  `subagent-...` branch), then `apply` with the same flags plus `--expect-sha256 <waveSha256>` from that plan. It runs the take-over and the
  commit of each branch serially in one process (authorship kept where the plan allows it, else the patch route with its attested record), skips
  and reports a refused member, and a repeat run reports `already-landed`. It does not push and does not kill a child: the branches whose children
  to kill with `manage_subagents` are printed, and so are the routine-repair heal and the `commit-pipeline-owned.mjs` commit, which you run
  yourself. The per-member route above stays valid for one member.
- **Briefing text, not a file pointer.** The generated `promptPointer` (`pipeline-briefing-file:` line) is admitted only in a direct
  Claude Agent call; an Antigravity call carrying it is refused `DBG-REF-CARRIER`. Pass the full generated briefing as `Prompt`,
  copied verbatim from the `--out` file including its final newline: the marker digest covers every byte, and a retyped or
  newline-trimmed text fails `DBG-GENERATED-DIGEST-MISMATCH`.
- **Delivery.** The child runs in the background and its completion message arrives in the SAME parent turn, at the next model
  invocation, as a `<SYSTEM_MESSAGE>`; the parent does not need to end its turn.
- **Hand-back and commit.** Hooks govern the child (see above): its writes, shell and commits pass the same PreToolUse guard and a denial
  reaches it verbatim. The child commits on its own branch; the Elephant's commit is the take-over above followed by the existing
  `scripts/goldfish-host-commit-recover.mjs` plan/apply route. There is no Antigravity-only commit mechanism and no in-session
  implementation by the Elephant as a sanctioned route.
- **The child's shell (measured 2026-11-30, three-runner greenfield).** On Windows an Antigravity child runs Windows PowerShell 5: no `&&`
  (one command per call), `Get-ChildItem`/`Select-String`/`Get-Content` for `ls`/`rg`/`cat`, and `rg` is absent unless probed. Every flash worker
  and Critic child that opened with bash forms lost 2-3 steps. The briefing carries `agent-obligations.md` §11, which states this per runner.
- **Not measured, so not assumed.** The spelling of `modelName` beyond the two values above, the descriptor state of a killed or
  failed child, descriptor timing, a hook at a child's end, and whether a global (Pipeline) hook install fires once or twice per child tool call.

### Legacy route (Codex-to-Antigravity)

```text
node <loaded-plugin-root>/scripts/elephant-implementation-dispatch.mjs dispatch --root <repository-root> --request <role-dispatch-request.json under the root> --result-path <new relative output file> --session-id <session id> --descriptor-sha256 <descriptor sha256>
```

It is documented as the Codex-to-Antigravity route, takes a signed session consent, and is not how an Antigravity-hosted Elephant
implements. Make at most one attempt and never retry a launched job. The child gets no stdin and is killed after its bounded timeout.

A returned `readiness-reviewer` design review has no `export-report` or `finalize` step on Antigravity; the per-runner step before `design-review-receipt.mjs create` is the table in `design-course.md`.

Read-only carriers are named in the `DISPATCH-WRITE-CARRIER-REQUIRED` refusal: `pipeline-core:critic`, `readiness-reviewer`, `plan-verifier`,
`consult-advisor` (and `browser-verifier` for the browser check of the built product). Prepare the call first with the command below. One example packet (field list: `schema`, `dispatchId`, `transport`, `role`,
`prompt`, `candidate{commit,tree}`, `requiredPaths`, `requiredPathSha256`, `resultDestination`):

```json
{ "schema": "pipeline.role-dispatch-request.v1", "dispatchId": "review-1", "transport": "antigravity", "role": "pipeline-core:readiness-reviewer",
  "prompt": "<briefing>", "candidate": { "commit": "<sha>", "tree": "<sha>" }, "requiredPaths": ["input.txt"],
  "requiredPathSha256": { "input.txt": "<sha256>" }, "resultDestination": { "kind": "return" } }
```

The closed request file of one child (flat host arguments around the packet, bare `TypeName` without `pipeline-core:`; `Model` follows the configured Antigravity duty route: **omit `Model`** on `critic` because its duty route is `inherit`, whereas `readiness-reviewer` and `consult-advisor` require their explicit configured native alias — `"flash"` by default for `duty.readiness`, `"pro"` for `duty.advisory`, or whatever `pipeline.user.yaml` selects; omitting `Model` or passing `"inherit"` on them is refused `DISPATCH-MODEL-MISSING` naming the configured selector):

```json
{ "packets": [ { "schema": "pipeline.role-dispatch-request.v1", "dispatchId": "review-1", "transport": "antigravity",
                 "role": "readiness-reviewer", "prompt": "<briefing>",
                 "candidate": { "commit": "<head-sha>", "tree": "<head-tree-sha>" },
                 "requiredPaths": ["specs/<feature>/prd.md", "specs/<feature>/spec.md"],
                 "requiredPathSha256": { "specs/<feature>/prd.md": "<sha256>", "specs/<feature>/spec.md": "<sha256>" },
                 "resultDestination": { "kind": "return" } } ],
  "TypeName": "readiness-reviewer", "Role": "Readiness Reviewer", "Prompt": "<briefing>",
  "Workspace": "inherit", "Model": "flash" }
```

The Goldfish briefing package for `prepare-dispatch.mjs goldfish --package` / `dispatch-briefing.mjs build|probe` uses exactly these field names (copy and fill; the write scope is `paths`, never `ownedPaths`; unknown keys are refused):

```json
{ "schema": "pipeline.dispatch-briefing-package.v1", "id": "<dispatch id>", "item": "<item slug>", "agentType": "goldfish-implementor",
  "modelId": "flash", "check": "<node test path>", "title": "<title>", "ac": "AC-1", "goal": "<goal>",
  "paths": ["<repo-relative write path>"], "context": ["<file the dispatch reads>"], "targeted": ["<exact check command>"] }
```

Resolve the already loaded plugin root first. The required entrypoint is
`scripts/antigravity-native-dispatch-prepare.mjs` below that root. The host tool
takes FLAT arguments, so build one closed JSON request file per child with exactly
`packets` (one packet) and the child's own fields `TypeName`, `Role`, `Prompt`, plus
`Workspace` or `Model` only when that call passes them (it may also carry `root`).
A request with a `Subagents` array prepares a batch-shaped call the current host
does not issue: its artifact is never consumed and the host call fails with
`AGY-NATIVE-ARTIFACT-MISSING`.

Run the existing CLI with its exact argv shape:

```text
node <loaded-plugin-root>/scripts/antigravity-native-dispatch-prepare.mjs prepare --root <repository-root> --request <native-dispatch-request.json>
```

Only after the command exits 0 and returns `status: "prepared"` may the
dispatcher call the native host tool. Pass the fields of the returned
`invocation` unchanged as the host tool's arguments. The preparation binds the
call, packets, repository root, candidate commit/tree, and required-input digests.
It publishes an expiring one-shot artifact; the immediate PreTool check consumes
it, rechecks those bindings, and rejects replay, expiry, candidate movement,
packet staleness and mutation. `AGY-NATIVE-ARTIFACT-EXISTS` means a prepared
artifact for this exact call is still valid: issue the call now instead of preparing again.

A subagent dispatched with `invoke_subagent` runs in the background and in parallel with its siblings, and its completion message is
delivered in the SAME parent turn, at the next model invocation, as a `<SYSTEM_MESSAGE>` (measured, M5/M6): the parent need not end
its turn. An earlier reading of the first greenfield run, that the Critic's message stayed under
`.system_generated/messages/undelivered/` while the parent kept working, is contradicted by that measurement; do not finalize the
review in the main context, which is not an independent review. Read the result from the completion message and from the files the
Critic or reviewer wrote.

A Goldfish makes no parallel file writes in one turn until the hook race is
fixed: state this in every Goldfish briefing built for this route, and have the
Goldfish issue its `write_to_file` and Edit calls one at a time, each after the
previous result.

For a rejection, keep the reported code distinct. Correct the closed request
or recreate a fresh preparation only for an unlaunched batch. Never invent a
packet, erase an artifact, retry a launched job, or treat preparation as model
execution or acceptance. Fresh Critic packets retain their refs-only evidence
boundary and all existing role and consent policy applies.
