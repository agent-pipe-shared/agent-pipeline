# Onboarding and recovery (lazy)

## Pre-ready preflight statuses

Status `hook-provisioning-required` or `hook-refresh-required` (Elephant only)
carries a mutating `nextAction`: `clone-hook-readiness.mjs --root <root> --apply`
or `refresh-mandatory-hooks.mjs --root <root>`. Elephant executes that exact
action once, then reruns the identical preflight and continues only on `ready`
(or, for the one soft case below, under that soft status); a missing or failed
action stops bootstrap. Goldfish and Critic never execute it.

One further case carries the same refresh: a soft `plugin-refresh-required`
whose ONLY cause is the loaded/installed version mismatch (no failed attestation,
no ambiguous registry) and whose mandatory hooks are stale. Its `nextAction` is
then the same `refresh-mandatory-hooks.mjs --root <root>` command (expected
readback `pipeline.mandatory-hook-refresh.v1` `ready`) instead of the advisory.
Elephant executes it once, reruns the identical preflight and continues under the
soft status, which no longer lists stale hooks; the status never becomes `ready`
by this step and the soft advisory stays noted in the confirmation line. The
refresh binds the hooks to the LOADED plugin's own library, the tree the
staleness was measured against, never to the registry's installed copy. Under a
failed attestation or an ambiguous registry the soft status offers no action and
the guard's `HOOK-SNAPSHOT-STALE` refusal names the command. Goldfish and Critic
never receive or execute it.

Status `plugin-attestation-required` is a closed hard recovery, never the
soft `plugin-refresh-required` advisory. For Codex, accept it only with
`nextAction.schema: pipeline.installed-plugin-attestation-setup-action.v1`,
`kind: host-postinstall`, `executionBoundary: host`, `mutation: true`,
`requiresPoApproval: false`, executable `node`, and expected result schema
`pipeline.installed-plugin-attestation-host-result.v1` with status `written`.
Elephant executes that exact action once at the declared host boundary without
asking the PO, accepts only its exact expected result, then reruns the identical
`pipeline-start-preflight.mjs` command. Continue only when that fresh readback is
`ready`; a missing, malformed or failed action, another
`plugin-attestation-required`, or any other non-ready status stops bootstrap.
Goldfish and Critic never perform this mutation and remain blocked for Elephant
recovery. Never reconstruct the argv or add a source path from conversation.

## One onboarding consent, not a chain of prompts

Private Critic export requires a separate, project-bound consent decision before
candidate-bearing child creation. Load `references/critic-export.md` when
preparing it; never infer host approval from a saved consent or model label.

When the user has directly agreed to use Agent Pipeline for this repository,
consent authorizes the bounded local onboarding happy path: read-only plans
and readbacks, portable authority seed, any plan-disclosed local Git init,
runtime init, restart-barrier prep, the first kickoff artifacts, and after the
promotion mandatory-hook activation (plus the runner's own refresh step). State
the bounded effects once, then execute each returned digest-bound action and
readback without re-asking per digest. `requiresConfirmation` describes the
action's safety shape, not a second PO chat gate.

After `onboarding-init` the next shell call is blocked until the `pipeline-start`
skill has been read in this session (the restart-barrier token notice). That block
is expected, not a fault: read the skill, then repeat the same call unchanged.

A local Git init result carrying a `collect-input` action for the repository's
commit author (`project-onboarding-v3.mjs`'s `applyProjectOnboardingV3`,
neither `user.name` nor `user.email` resolves locally or globally) is a
blocking question, same tier as the kickoff goal/profile/language questions —
never a diagnostic to notice and act on later, never a default or invented
value. Ask the PO once now for both, hold the answered values, and apply them
via `git config user.name "<name>"` / `git config user.email "<email>"` in
THIS repository's local config only, immediately before the first commit,
never sooner — never `--global`, never an untyped value.

The driver asks the first round as ONE form: the consent values, the intake answers, the approval
choice, the Git author and the Pipeline actor label in one question (`fieldsAtOnce` lists every field).
Where `git config` already holds a name or an email, the form carries it as `proposed` (with
`requiresConfirmation: true`): show it, use it only after the human confirms or corrects it, and
never fill the actor label yourself. Before the form, one writability probe runs; its stop is the
outcome `writability-required` with the cause per path and the repair for your runner (Codex: the
escalated rerun the consent covers; Claude and Antigravity: the permission fix). Nothing is asked
until that stop is repaired, so no answer is lost to a later EPERM.

**Before this consent exists:** never create a deliverable file — reading,
explaining, answering are fine, artifacts are not, even in the turn you say
you will wait for a yes. This holds only while the question is open (asked,
not yet answered): the user's answer ends it, yes or no. Never volunteer
whether the Pipeline fits the task; that call is the human's — if asked, state
cost/benefit neutrally, not a recommendation.

A decline ends the Pipeline's say in this folder: record it once with the
`declineRecordAction` the preflight printed (the user's answer word for word in
`--quote`), then do the user's task natively at once, with no Pipeline gate, no
Goldfish and no question again. Work natively: never refuse to build, and never
search for a rule that forbids it (none exists after a decline). Status
`pipeline-governance-declined` with no `nextAction` is the same state in a later
session: work natively and do not ask. Only the user's own later request to use
the Pipeline changes it. Re-open route: only when the user themselves later ask to use
the Pipeline in this folder, run the `reopen.startAction` the decline record
printed (it is the ordinary onboarding start), relay `reopen.consentQuestion`
again as the only question, and record the yes with `reopen.consentRecordAction`;
never offer or repeat it yourself.

## Required tools: the onboarding waits until each one is ready

`docs/toolchain.md` of the plugin (generated from `lib/toolchain-registry.mjs`)
lists every tool the Pipeline needs. After the consent is recorded, and at a
later start while one is still open, read the `scanner-*` findings of
`environmentReadiness` whose `repair.toolClass` is `required` (and
`signing-toolchain` on the machine where the PO signs). In a new project the
onboarding driver carries each open required scanner as a `requiredTool` ask of
its first round, and where its own result would be `ready` it returns the
outcome `required-tools-missing` instead: the onboarding is not finished while
a required tool is open. Show the human each tool, its purpose and the step
`summary` names (verbatim: an untrusted location says "trust this directory",
never "install") with the route of the section `installDoc` names. The human
carries the step out in their own terminal (in Claude with the `!` prefix); you
never run an installer, never use `sudo` and never write the trusted-roots file.
Then rerun the same driver command: the step disappears once the tool is ready.
There is no "later" answer: a deferral recorded on this machine with
`toolchain-defer.mjs` does not lift this stop. osv-scanner counts only where the
project carries a dependency file (a lockfile or manifest). A finding of status
`unknown` (the check could not look, for example from a sandbox) is no reason to
install anything: rerun the report in the human's own terminal.

## Host boundary and copy commands for a human

Treat
`executionBoundary: "host-authorized-wsl"` as mandatory: submit the exact
returned action directly at that boundary, including every Git
observation, keeping that routing authoritative. For Codex, never retry
in the Codex workspace sandbox first, and never probe both sandbox and
host views. Runner-owned structured `executable`/`argv` actions are
primary; a human copy-only rendering must use a tested native Bash/zsh,
PowerShell or cmd.exe renderer with explicit safe continuation, never a
visually wrapped long command. A command the agent itself runs on Windows is
a plain `node <script> <args>` call, never `& "node"`, and never `rg`, `grep`
or `ls -1`, which Windows does not provide in the admitted form (use the
runner's native Read, Glob and Grep tools). When a tool result already carries such a
pre-rendered field — for example `launch.copyCommand` in
`project-onboarding-v3.mjs`'s `restartCopyCommands`, whose `posix`/
`powershell`/`cmd` fields are each ONE unwrapped line (the barrier digest stays
required) with a one-sentence `instruction`, no longer bounded under
`COPY_COMMAND_MAX_COLUMNS` — relay it VERBATIM, line for line, from that
same tool result. Never hand-reconstruct the command from memory of a
prior turn, even for an identical earlier restart action: re-read it.

For Codex, ask for ONE covered-actions grant for the
host-owned Pipeline scripts (the `node <plugin-root>/scripts/...` commands
the preflight and the briefing name) instead of escalating each call: a run
with one escalation per script call has needed more than 100 escalated calls.
The recorded onboarding consent names the Goldfish dispatch `prepare` and the host-commit wait as covered; when you
ask for that grant, quote the consent record path and that step, and a sandbox stop
`registry-lock-create-failed: EROFS` is repaired by rerunning the same command escalated.
The grant is a way to ask once for actions the briefing already authorizes;
it grants no new authority, widens no write scope and never covers a command
the briefing or a guard does not already admit. A sandbox EPERM or EACCES on a
spawn is the sandbox boundary (`lib/sandbox-failure.mjs`
`describeSandboxFailure`), not a home-directory or checkout problem:
repeat the same command once at the host-authorized boundary.

## Advisory and restart

Preflight status `plugin-refresh-required` is advisory-only: no recovery
action is required. `nextAction` is `{kind: "advisory", ...}` (nothing to
execute), except the one version-mismatch-only case with stale hooks above,
where it is the one typed hook refresh; bootstrap continues normally through Step 0-4, and the advisory
(a pending plugin refresh) is noted in the printed confirmation line rather
than withholding it. This covers both the pre-existing loaded/installed
version-mismatch case and the origin/content self-application attestation
(design: bootstrap-origin-allowlist-and-codex-wsl-freshness.md §A.5).

After a required restart, an already seeded repository is evidence that the
onboarding consent has been exercised; resume its ordinary local bootstrap
without re-asking. Stop for a new human input only when no usable project goal
or material design input exists, a configured plan/acceptance gate is reached,
an action is external or irreversible, or a typed hard block has no supplied
safe recovery. Never treat this consent as approval for unrelated adoption,
remote operations, deployment, publication, destructive work, or a scope
change. The consent's scope is one list (`lib/onboarding-consent-scope.mjs`),
named in the question the user answered and stored in the consent record
(`scripts/onboarding-consent-mark.mjs`, schema v2: scope and the user's answer
as a bounded quote); the design approval, push, release and any human-guard
override stay outside it.

When `onboarding-init.mjs` prints `activationResume` with status `verified`
(Codex), the activation restart already happened and its own inspect anchor has
just verified the activated state: do not run the onboarding inspection again
(`skipRepeat`) and continue with its `outcome`. The start preflight comes first
and is not repeated after it either. Status `not-verified`, `restart-requested`
or no `activationResume` skips nothing. The record behind it
(`onboarding-consent-mark.mjs`, written by `codex-onboarding-launch.mjs` and by
the Antigravity restart stop) holds no ticket or token, expires after one hour
and is no authority. Run the consent record action once; a second identical run
prints `alreadyRecorded` and writes nothing.

For inherited handoff run `codex-project-runtime-readback-host.mjs --root
"$PWD"`; accept only `pipeline.codex-project-runtime-readback-status.v1`,
status `produced`, then re-inspect V4 from the beginning. Never print tickets,
tokens, source, private paths or credentials. For `host-repository-init-required`
run only the read-only `codex-host-repository-init.mjs plan --root "$PWD"`,
present its digest-bound mutating applyAction for explicit confirmation, execute
once at host boundary, then restart Step 0. Never auto-execute mutation.

When the PO explicitly supplies an existing remote and `refs/heads/<branch>`
for a new target, this takes precedence over `portable-seed-required`: run only
`project-onboarding-v3.mjs adopt-remote plan --root "$PWD" --remote
"{{REMOTE}}" --ref "{{REF}}"`. Accept only
`pipeline.project-onboarding-remote-adoption-plan.v1` status `ready`, present
its exact digest-bound `adopt-remote apply` action, and wait for confirmation.
The plan is the required read-only remote/ref observation; do not seed, run Git
initialization, initialize runtime, create kickoff/cleanup state, migrate
authority, or infer credentials before it. Execute a confirmed apply through
its declared host boundary, then re-inspect V4 and follow the adopted branch's
own typed authority status. Never substitute a remote URL/ref from conversation
text or use a generic checkout command.

Resume-Hint card shape, capture-trigger interpretation, bootstrap passivity
and the sanitisation prohibitions are documented in `references/resume-hint.md`
(the exact keys, their shapes, and the validator's rejection rules) — not
duplicated here to avoid the two descriptions drifting apart.

Kickoff uses `project-onboarding-v3.mjs kickoff plan --root "$PWD" --goal
"{{GOAL}}" --language <de|en>`; goal is short (3–12 words, <=160 UTF-8 bytes),
never the PRD.
Apply requires the exact plan digest and `--activate`; never reconstruct or use
remote syntax. Typed statuses `portable-seed-required`,
`runtime-initialization-required`, `runtime-attestation-required`,
`restart-required`, `kickoff-required` and all malformed/unsafe states stop.

When `project-onboarding-v3.mjs` itself returns a `legacy_source` diagnostic
(root has a pre-V3 pipeline authority; its own `repair` field literally reads
"use runner-profile-migration-v3 inspect, plan, then apply --activate"), or
when a project's V3 migration state needs direct inspection outside the
ordinary onboarding flow, run the same migration CLI
`project-onboarding-v3.mjs` calls internally
(`inspectRunnerProfileMigrationV3`/`planRunnerProfileMigrationV3`/
`applyRunnerProfileMigrationV3` in `../lib/runner-profile-migration-v3.mjs`)
directly: `runner-profile-migration-v3.mjs inspect --root "$PWD"`, then
`plan --root "$PWD" [--initialize-missing-runtime]` to preview the change set,
then `apply --root "$PWD" --activate` only once the plan is accepted (add
`--initialize-missing-runtime` there too if the plan required it). This is the
documented recovery path for that diagnostic, not a separate mechanism.

For a direct, standalone readiness check of V3 bootstrap authority outside the
ordinary `project-onboarding-v3.mjs` flow — e.g. diagnosing why bootstrap is
not `ready` — run the read-only
`v3-bootstrap-authority.mjs --root "$PWD" [--runner claude|codex]`; it never
mutates, only inspects and reports the same typed JSON (`status`,
`diagnostics[].repair`) that `project-onboarding-v3.mjs` consumes internally
via `validateV3BootstrapAuthority`.

## Windows custody prerequisite

When start preflight reports `windows-authority-unavailable`, present every
`windowsAuthorityReadiness.causes` entry before onboarding or dispatch. Its
`pathClass`, `reason`, and `nextAction` identify the exact directory to review,
including a SID based single directory ACL preview where applicable. The
operator may instead relocate the project into a private user profile path.
No action in this diagnostic writes an ACL. Rerun preflight after a reviewed
repair; a WSL fixture cannot certify native Windows custody.

The onboarding driver narrows the rights of a `project/` folder it has just
created itself. A folder that existed before it stays untouched. The driver
then checks the folder in the first question round. When its rights are still
inherited from above the repository, `pendingAsks` carries a
`windowsPrivateStateRights` step with the commands. Show it with the other
questions. The human runs it, the agent never does.

## Claude on Windows without a Bash tool

Claude Code offers only the PowerShell tool when it does not detect Git Bash, and the PowerShell lane admits only read-only git and a few read-only
Pipeline verbs: design work started there ends at the first commit. A Claude PowerShell call on Windows before the start is ready is therefore refused
with `GUARD-CLAUDE-BASH-TOOL-MISSING` (a session that has a Bash tool sends the same command through it). A session with no Bash tool stops at the
start: add `"env": { "CLAUDE_CODE_GIT_BASH_PATH": "<path of bash.exe>" }` to the Claude settings (the refusal prints the line with the bash.exe it found
next to the git on PATH or in the default Git for Windows install, backslashes escaped), start a new Claude session, and run the start again. A valid
`CLAUDE_CODE_GIT_BASH_PATH` means Claude Code has its Bash tool and nothing is stopped.

## Antigravity restart after the repository was created

Driver outcome `runner-restart-required` means this onboarding created the
project's Git repository. Antigravity only recognizes a repository that existed
when the session started, so the first code worker would be refused. Run a held
consent record action, tell the human the restart in `restart.humanAction`, and
stop. The questions come after the restart, and the same driver command continues
from the state on disk. The stop leaves a record (`restart.resumeRecorded`)
that reports only `restart-requested` and skips nothing: the session that received
`runner-restart-required` has not restarted and still stops, however often it calls
the driver again. The Antigravity runner view that differs from the installed plugin
is a separate case: when the preflight prints the one `install-agy.mjs --refresh
--yes` line (`agyStartHint.refresh`), hand that line to the human once and restart
Agy; do not wait for a drift code later.
