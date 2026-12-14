# The push-approval gate, and what a human actually has to do

Load this when a session reaches, explains, or is about to discuss the push
gate. Everything here is about the moment a **human** has to act; the session hands over `poNow` verbatim once (distinct ACCEPTANCE / GUARD OVERRIDE / PUSH / PR-MERGE / PLAN banner plus POSIX and PowerShell commands, nothing to paste back). Under Signature Waiter v2 (`gates.signature_wait: auto`, default), Claude Code (`run_in_background: true`) and Antigravity (`run_command` with `WaitMsBeforeAsync: 500`) start `proof-wait.mjs` in the background first and emit `poNow` as their final visible message, while Codex emits `poNow` verbatim in commentary first and then runs `proof-wait.mjs` as one foreground `exec_command`; setting `gates.signature_wait: off` in `pipeline.user.yaml` or `PIPELINE_SIGNATURE_WAIT=off` opts out to chat-reply mode (emit `poNow` in the final visible message, stop without launching `proof-wait.mjs`, and wait for the PO's chat reply).
Once proof arrives (or the PO replies in chat in `off` mode), emit one brief user-visible confirmation line to the PO (e.g. `"Signature verified — continuing automatically."` or `"Signature detected — verifying proof and continuing."`) before or alongside running the next recording step, and verify the proof directly (or via `inspect`). Validity defaults to 3h (merged acceptance+push 12h), local time then UTC, with renewal guidance; a new commit voids the prepared approval.

> **Changed under [ADR-0061](../../../../../docs/adr/0061-uniform-human-approval-ceremony.md).**
> In `signature` mode the human's part is now **one command, the word
> `approve`, and the passphrase** — `authorize-critical` collapsed the old
> two-step `prepare-critical`/`approve-critical` shape into a single
> invocation. The sections below describe both the current shape and what it
> replaced, because a repository running an older plugin build still walks the
> old one. See `docs/push-release-flow.md` (repo-root path; a hosted project
> without that path reads the vendored copy at
> `${PIPELINE_PLUGIN_ROOT}/docs/push-release-flow.md` instead, per
> `pipeline-start` SKILL.md's canon-reference rule) for the full, canonical,
> layer-by-layer description this reference summarizes.

## The fast path to the signature (NVA-V4-PUSHDRIVER)

Before hand-running the layers below one at a time, one command chains the
preparatory push layers up to the point of signature:

```
node "${PIPELINE_PLUGIN_ROOT}/scripts/push-init.mjs" --root <repo> --by <name> --remote <remote> --destination refs/heads/<branch> [--base <ref> --candidate <ref> [--record-ref <ref>]]
```

`--by` is an actor attribution, not a substitute for approval. Fill it only with
a value the PO supplied for this exact command, never with a name you inferred.
The name the PO recorded once for this machine (`po-human-approval.mjs set-operator-label`)
is PO-supplied: the recording verbs (`approve-push`, `approve-spec-addendum`,
`approve-critic-acknowledgement`, `approve-gate-change-acknowledgement`,
`approve-maintenance-red-check`) use it when `--by` is left out, so the actor name is not
asked again. Every signing step waits for the proof itself (`proof-wait.mjs`, started after the
signing command is in your message text): the PO has nothing to paste back. A re-call of a
recording verb with the proof it already consumed for the identical request answers
"already recorded" with exit 0 and changes nothing. After an expired proof the old scratch
mirrors are set aside (renamed `*.expired-*`) before the next signing request.
`pipeline-state.mjs render-signing-request --kind spec-addendum --addendum <path>` prints a
pending Spec-addendum signing command read-only (no `approve`, no `--by`).

A calibration that still says `repositoryMode: local-only` on a project that now
has a remote is corrected with `node "${PIPELINE_PLUGIN_ROOT}/scripts/repository-mode-promote.mjs" --root <repo> --to remote-tracked`.
`push-prepare` names it when it applies.

Use the absolute `pluginRoot` from the current ready start-preflight result for
`PIPELINE_PLUGIN_ROOT`. Never substitute a project source-tree
`plugins/pipeline-core` path: the lifecycle guard admits the loaded runtime
copy, not a lookalike checkout script.

It runs the same read-only checks documented in `docs/push-release-flow.md`
layer by layer, in their existing order, and reports the first one that is
not green — it never replaces those per-layer commands, only saves running
them one at a time when nothing needs individual attention. **It stops at
the signature and never executes it**: once every precondition is green it
prints the exact `authorize-critical` command below, already filled in, for
the human to run — the driver itself cannot sign it, approve it, or clear
any gate.

## `pr-flow` PR merge ([ADR-0131](../../../../../docs/adr/0131-pr-flow-signed-pr-merge-executor.md))

When `project/pipeline.json` sets `branchModel: "pr-flow"`, `push-init.mjs --target --root <repo>`
emits an additive `prMergeCommand` hint for feature branches. Two PO-authorized
routes merge the pull request without raw `gh pr merge` (which stays refused by
`guard-push`) and without any local checkout switch:

1. **Combined 1-signature Push + PR-Merge route (no fourth signature):**
   Pass `--pr-merge [--pr-base refs/heads/main] [--merge-method merge|squash|rebase] [--delete-remote-branch true|false]`
   to `push-init.mjs` (or `push-prepare.mjs`). `authorize-critical` receives
   `--subject scratch/push-pr-merge-subject-<sha16>.json` and discloses the PR base ref,
   merge method, remote-branch deletion flag, repository fingerprint, and that no local
   checkout switch occurs. Once the PO signs and `proof-wait.mjs` returns `status: "proof-present"`,
   emit one short visible status line (e.g. `"Signature detected — verifying proof and continuing."`)
   before running the next tool call, then run in sequence:
   `pipeline-state.mjs approve-push ... --pr-base <base> --merge-method <method> --delete-remote-branch <bool>`
   -> `git push ...` -> `gh pr create --base <base-short> --head <head-short>` ->
   `node "${PIPELINE_PLUGIN_ROOT}/scripts/pr-merge-executor.mjs" execute --root <repo> --pr <PR_NUMBER> --remote <remote> --head-ref <head-ref> --base-ref <base-ref> --merge-method <method> --delete-remote-branch <true|false>`.
2. **Standalone PR-Merge route (for already-pushed PRs):**
   Run `node "${PIPELINE_PLUGIN_ROOT}/scripts/pr-merge-executor.mjs" prepare ...` to write
   `scratch/pr-merge-request-<intentSha256>.json`, have the PO run
   `po-human-approval.mjs sign-intent --repo-root <repo> --request <file>` once, emit the
   visible post-wait acknowledgement line when proof arrives, and run
   `pr-merge-executor.mjs execute ... --request <file> --proof <proof>`
   (single-use proof; replay is refused with `PR-MERGE-PROOF-REPLAY`).
3. **Remote-only branch deletion:**
   When `--delete-remote-branch true` is bound, `pr-merge-executor.mjs` never runs
   `gh pr merge --delete-branch` and never runs `git checkout` / `git switch` / `git pull`;
   it deletes only the remote branch via `gh api -X DELETE repos/<owner>/<repo>/git/refs/heads/<branch>`,
   preserving local working trees and open editor/IDE file locks.

## Who prepares, who signs (every runner)

On Claude, Codex and Antigravity alike the agent runs every preparation step itself
and hands the PO only the sign-off command, already filled in. The PO never
prepares, seeds or digests anything for the agent.

| Kind | The agent prepares | Only the PO runs |
|---|---|---|
| push | `push-init.mjs` (or `push-prepare.mjs`), the threat-model artifact, the filled `authorize-critical` line | `po-human-approval.mjs authorize-critical` |
| deploy, publication, release-preflight | `po-human-approval.mjs prepare-critical` / `verify-critical`, the subject digest | `authorize-critical` with that digest |
| Critic-bound (residual acceptance, Critic export, Critic consent) | the request file under `scratch/` | `sign-intent --request <that file>` |
| design approval | `pipeline-state.mjs inspect`, the design-approval request file under `scratch/` | `sign-intent --request <that file>`, then the agent runs `approve-plan --design-approval-request` |
| a denied guarded edit | `guard-human-override.mjs plan`, `prepare-for-signature`, then `authorize-by-signature --proof` after the PO signed | `sign-intent` on the prepared request |

Request files always live under `scratch/`, never elsewhere. A refusal that names
a signing command means: hand that exact command to the PO and keep preparing.

## The one setting

`gates.push_approval` in `pipeline.user.yaml` decides how a human clears a push.
Two supported values:

- **`signature`** (the default, and what an unreadable or unrecognised value
  resolves to): the human produces a detached Ed25519 proof with a private key
  that lives **outside** the repository. Presence of a valid, correctly-bound
  signature *is* the authorization — there is no in-session step that activates
  it afterwards.
- **`chat`**: the human clears it in the session. Still bound to the exact
  candidate commit, still labelled in the record — but it is an **attribution
  record, not a proof**.

Both stay commit-bound. Neither grants anything to the guard union's absolute
prohibitions: no force-push, no history rewrite, no deleted protected branch or
tag, no skipped hooks. Those have no route under either value.

**`chat` is a posture choice, not an escape hatch.** If a session hits a
confusing refusal under `signature`, the answer is to read the refusal, not to
change the mode. Proposing a downgrade because a ceremony was awkward teaches an
operator to weaken a gate whenever it is inconvenient, which is the one habit
this gate exists to prevent. A human may choose `chat` deliberately, for a
project where an attribution record is the honest level of assurance. That is
their decision to state, not a session's to suggest as a fix.

## `gates.push_approval` has already decided the route — walk it, do not offer alternatives

The setting is not a preference a session re-opens per push; it is a standing
decision the human already made. When a push needs clearing, the job is to
state which mode this repository runs, what that mode requires of the human,
and the exact command — then wait. It is not to lay out a menu of ways past
it. A session that offers alternatives is asking, in substance, to be let off
the route the human configured, and a human who then has to name the plain
route themselves ("I want to go the normal signature way — that's what it's
for") is proof the session failed at its one job here, not proof the route was
too heavy to state directly.

**What `signature` mode actually costs the human, stated plainly: one command,
the word `approve`, and the passphrase.** `authorize-critical` computes and
fills in every dynamic value (the subject hash, the candidate binding, the
expiry) before it ever reaches the human's terminal; the human's part is
typing `approve` and then their passphrase at the prompt. That is the whole
ceremony, and a session has no honest basis for describing it as complicated,
burdensome, or something to route around — it isn't, on the numbers above.

**Two evasions have already been observed, name them for what they are and
why each is worse than the ceremony it dodges, not merely disallowed:**

- **Proposing a mode change** (suggesting `chat` because `signature` felt
  awkward) is covered above — it trades real proof for an attribution record
  to make an inconvenience go away, which is exactly the habit the gate
  exists to prevent.
- **Offering to push it yourself, or having the human push instead of running
  the ceremony,** is a second, distinct evasion and is not a lighter path: it
  moves the actual work onto the human by hand, and it abandons the
  commit-bound record the gate exists to produce in the first place. A push
  made this way carries no proof and no attribution record — a worse outcome
  than either mode of the ceremony it was offered as an alternative to.

**An awkward or failed earlier ceremony is not evidence the route is wrong.**
The live failures this reference documents below (a prepared approval dying
under a fresh commit, a stale trust record, an unnamed proof file) each have a
specific, diagnosable cause. The correct response to a confusing refusal is to
diagnose it — read the refusal, check against the causes below, ask the
`repair-map.mjs` planner — never to propose changing the mode or shifting the
push onto the human because one attempt went badly.

## The classifier's refusal surface is wider than "push"

Do not assume the harness auto-mode classifier only watches `git push` and
`git restore` (the two actions `docs/push-release-flow.md` names as its
headline risk). A live session has also had it fire on a bare read-only
`Read` of a guard script while investigating how the push gate works —
escalating a routine look-around into a sub-agent dispatch the PO then
rejected as overkill. Expect it to be able to fire on read-only
investigation near this gate too, and do not treat a hit there as a sign
something is broken.

## Never guess whether a refusal can be lifted — ask

```
node <plugin-root>/scripts/repair-map.mjs
```

`<plugin-root>` is the absolute path the bootstrap printed as `plugin root`;
substitute it yourself. The guard admits that exact path and nothing else, so a
repository-relative form is refused — and a consumer project has no
`plugins/pipeline-core/` directory to point at in the first place.

It queries the real override planner at runtime and separates answers that all
look like "refused" from the outside. Do not restate its verdicts anywhere; a
second copy goes stale exactly when someone is stuck and least able to check it.

## Three things that will happen to the human, and are not their mistake

Measured during one live ceremony on 2026-08-08, in which the PO of this
repository needed **three attempts** to open a single maintenance window. Say
these *before* they happen, not after.

**1. A prepared approval dies if a commit lands before it is installed.** The
signed subject binds the candidate commit; the install step compares it against
the repository's current `HEAD` and refuses on any difference. The ceremony sends
the human to another terminal by design, and the session keeps working meanwhile.
So: **stop committing between preparing an approval and installing it**, and say
so when you hand the human the command. Uncommitted working-tree changes are
fine — only a new commit breaks it.

**2. A trust record written before `humanName` existed reports as a key
mismatch.** The refusal says the external trust policy does not match the local
public key. It can be true, and it can equally mean the key is correct and the
record is simply older than the field. The two digests are identical in that
case. The route that works is to move the trust record aside and re-run `setup`
with `--human-name`, which regenerates it from the same public key; re-running
`setup` on top of the existing record does **not** repair it.

**3. The signing step writes a proof file and does not name it.** It prints a
signer block and succeeds. The install step then asks for `--proof` and refuses
with a message about supplying it from outside the repository — a true statement
that answers a question nobody asked. The file is in the same external key
directory, named for the same subject. Look there.

## The commands, and who runs which

Everything a session may run is read-only or verify-only. The signing step is the
human's, in their own terminal, at their own prompt — a session never handles key
material and never types a passphrase.

### The human's one command (current shape)

```
node plugins/pipeline-core/scripts/po-human-approval.mjs authorize-critical \
  --repo-root <repo> --directory <external-po-dir> \
  --feature-id <featureId> \
  --plan <repo-relative-PRD-path> --spec <repo-relative-spec-path> \
  --kind push --subject-sha256 <hash> --expires-at <ISO-8601>
```

Prepares the candidate-bound request and signs **that** request in one
invocation, stating the action kind, candidate commit/tree, subject binding,
expiry, and what the approval does not cover immediately before the passphrase
prompt. The human reads it and enters the passphrase; no typed `approve` is
asked for, because the passphrase of the protected key is the one human act.
That is the whole human ceremony. The agent cannot run it — signing needs the private key, and
`po-approval-gate.mjs` deliberately cannot reach `authorize-critical` at all.

**Do not hand-format this command.** It carries seven dynamic, hash-bearing
values, and hand-quoting/line-wrapping a long multi-flag command is exactly
the failure mode already found and fixed for the unrelated host-boundary
retry route (`codex-pretool-guard.mjs`'s `copyCommand`, GF-094) — corrupting a
human's real terminal is a worse outcome here, a signing ceremony, not a
kickoff retry. Call `authorizeCriticalPushCommand({ repoRoot, directory,
featureId, plan, spec, subjectSha256, expiresAt })`
(`plugins/pipeline-core/scripts/po-human-approval.mjs`) instead of composing
the command text yourself. It returns the exact assembled `argv` (with
`launcher` defaulted to the script's own resolved path — never a value you
could get wrong) and a `copyCommand` field with `posix`/`powershell`/`cmd`
renderings, each a block bounded under `COPY_COMMAND_MAX_COLUMNS` (unlike
`launch.copyCommand` in `project-onboarding-v3.mjs`'s `restartCopyCommands`,
whose renderings are one unwrapped line each).
Relay `copyCommand`'s rendering to the human VERBATIM, line for line, exactly
as the existing restart-process rule already requires (`SKILL.md`) — never
hand-reconstruct it from memory, even for a value seen before.

Two things to pass on to the human:

- **`--repo-root` must be an absolute path.** `.` is rejected, and the refusal is
  a bare usage dump that does not say why. `"$PWD"` works.
- **The key directory** is supplied with `--directory`, or resolved from the
  machine-scoped configuration plane, or from the documented environment
  variable — in that precedence. Recording it once in the machine plane removes
  the question permanently.
- **The independent audit store** of the run audit manifest is the optional machine-plane key `auditStore` (an absolute directory outside any repository in `<home>/.agent-pipeline/machine.json`): push-init, the publication readback, the proof follow-up and the release read it when `--audit-store` is not given (precedence: flag, `auditStore`, `PIPELINE_AUDIT_STORE`).

**When none of those sources resolve a value, this is a stop-and-ask
condition, never a guess.** `po-human-approval.mjs` itself already refuses
cleanly on a genuinely missing directory — a clear error naming all three
routes, not a silent default or invented path — but a session must not read
that refusal as license to invent a value either, and must not reach the
refusal at all before asking. The same as kickoff's goal/profile/language
questions (`pipeline-start` SKILL.md's kickoff-intake section): ask the PO
once, as a real question with context, before running the command — never
infer, default, or reuse a path the PO did not type, and never retry with a
different guessed path after a refusal. Ask, in substance: "Where should
your PO signing key material live? This directory holds the private key
that proves your approvals — it must live **outside** this repository (nothing
in it is ever committed), and if it is lost, that key can no longer sign
approvals and a new key/authority record has to be created instead."

### Git transport credentials are not the PO approval proof

Two different secrets meet at a push and must never be confused. The **PO
approval proof** is the detached signature over the candidate, made with the
PO key in the directory above. The **Git transport credential** is whatever
lets `git push` reach the remote (an SSH key, a credential helper, a token
store). The Pipeline never needs to read, choose or name the transport
credential: `git push` already uses the one the repository and the machine are
configured with.

When a push fails for transport reasons (authentication refused, host key
unknown, no credential), use the **configured route** only: read the remote URL
(`git remote get-url <remote>`), the effective SSH settings for that host
(`ssh -G <host>`, which prints the configured `identityfile`), or the
configured helper (`git config --get credential.helper`). Never list a
credential store (`ls ~/.ssh`, a keychain, a token directory) and never guess
key filenames one after another; a refused read of a credential store is not a
prompt to try names. If the configured route does not resolve the credential,
ask the PO **one** question with context, early, before any further attempt:
which credential or remote this repository should push with. Then retry once
with what the PO named.

Resolve this before the first push is prepared, not after it fails, and ask at
most once per repository. `push-init.mjs` asks it once at the first push setup
and remembers the answer (the credential's name or the remote, never its content)
in this machine's own Pipeline file (the first setup call takes the flags `--transport-kind
ssh-key|credential-helper|configured-default` and, when the kind needs one,
`--transport-reference <name>`),
never in a tracked file or the calibrated handover; every later `push-init.mjs`
reads it back as `transport` instead of asking again.

**A recorded SSH key is named in the printed push line (C75 M2, R-20).** When the recorded kind is `ssh-key`,
every push line `push-init.mjs` prints is one exact form, `git -c core.sshCommand="ssh -i <recorded key path> -o
IdentitiesOnly=yes" push <remote> <source>:refs/heads/<branch>`, and its result carries `pushIdentity` (`status`
`named`, or `no-named-form` with its repair when the key path has a space or a character the form cannot carry).
Hand that line over unchanged: no temporary SSH config, no narrower hand-made form. `guard-push` admits the identity
only when it equals, byte for byte, the identity derived from the transport recorded for the push's remote; another key,
no `IdentitiesOnly`, an extra ssh option, a second `-c`, `GIT_SSH`/`GIT_SSH_COMMAND` or a repository calibrated for the
anonymous-public host alias is refused with a `GUARD-PUSH-SSH-IDENTITY-*` code and its repair. The identity never
replaces the approval: the push is judged by the same gates as the plain form. Right after it,
`publication-readback.mjs record` checks the remote's ref against the pushed candidate (`--candidate <commit>`; HEAD when omitted)
and prints one typed result.

### The two-step shape (superseded as a human step, still supported)

```
node plugins/pipeline-core/scripts/po-approval-gate.mjs prepare-critical ...
node plugins/pipeline-core/scripts/po-human-approval.mjs approve-critical \
  --repo-root <repo> --directory <external-po-dir> --kind push
```

Still exists and is unchanged for programmatic use, and is what a repository
running an older plugin build still walks. It is no longer the human's path: a
failed `prepare-critical` followed by a successful `approve-critical` can sign
the **stale** request still on disk, with a confirmation that looks entirely
normal — the failure mode `authorize-critical` removes by construction. Do not
offer this shape to a human as the current ceremony; `docs/push-release-flow.md`
carries the full detail (subject-sha256 computation, external-directory
verification, etc.) for whichever shape a given repository is actually running.

## What a session should say, and what it must not do

Say: which mode this project is in, what that requires of the human, the exact
command with the digest filled in, and the three warnings above that apply.

Do not: propose a mode change to get past a refusal, construct a workaround for a
guard, re-run a ceremony step the human already completed, or claim an approval
exists without reading it back.
