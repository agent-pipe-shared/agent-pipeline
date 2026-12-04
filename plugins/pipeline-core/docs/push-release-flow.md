# Push & release flow — end to end, as it actually works today

> Read this once per session before a branch push or a `main` release. It
> exists because the 2026-08-07 0.5.2 release session rediscovered this same
> flow live, by trial and error, including two wrong assumptions corrected
> only by a failing guard message — see
> `backlog/items/2026-08-07-push-release-flow-unusable-for-third-party-adopters.md`
> for the finding this document is the first remediation step for.

> **Changed on 2026-08-07, after the 0.5.3 release, under
> [ADR-0061](adr/0061-uniform-human-approval-ceremony.md).** The human's part is
> now **one command, the word `approve`, and the passphrase** — layers 2 and 3
> collapsed into `authorize-critical`, and layer 5's `OVERRIDE GG-03` ritual is
> gone for a signed push. The sections below describe both the new shape and what
> it replaced, because a repository running an older plugin build still walks the
> old one. The version that ships this is `0.5.4`.

Your project's `pipeline.user.yaml` selects `gates.push_approval`. The
`signature` setting is the strictest supported mode, and the main path below
describes it. A project configured for
`chat` mode skips layers 2+3 entirely: `pipeline-state.mjs approve-push`
takes only `--by --remote --destination`, no proof files, and the human
clears it by typing a confirmation in-session rather than signing anything.

**2026-08-18 update (PHX-WP-PORT-ADR0061-AUTHORIZE-CRITICAL):** layers 2 and 3
below are now collapsed into `authorize-critical`, and layer 5's `OVERRIDE
GG-03` ritual is unaffected by this port (that layer's own design question is
still tracked in
`backlog/items/2026-08-07-push-release-flow-unusable-for-third-party-adopters.md`
candidates #2-#4 and this port's own forbidden-scope note) — see
[ADR-0074](adr/0074-port-authorize-critical-ceremony.md).

## The five layers, in order

Five authorization layers, plus one preparatory step (1b) that authorizes
nothing and gates nothing at the push itself — it exists so that the range being
signed for has been compared against the decisions that govern it.

**One command drives layers 1b through the readiness check ahead of the
signature (NVA-V4-PUSHDRIVER):**

```
node "${PIPELINE_PLUGIN_ROOT}/scripts/push-init.mjs" --root <repo> --by <name> --remote <remote> --destination refs/heads/<branch> [--base <ref> --candidate <ref> [--record-ref <ref>]]
```

`PIPELINE_PLUGIN_ROOT` is the absolute `pluginRoot` from the current ready
Pipeline-start preflight. It is the loaded runtime authority. Never replace it
with a repository `plugins/pipeline-core` path: a source checkout can differ
from the loaded plugin and is not an admitted lifecycle entrypoint.

`push-init.mjs` chains Layer 1b (when `harness/scripts/check-doc-reconciliation.mjs`
exists in the target project; `--base` AND `--candidate` both become required
the moment it does — this driver never invents either, since which commit is
the candidate is exactly the same kind of domain decision as which commit is
the base), the cheap satisfiability preflight, and the full `push-prepare.mjs`
readiness report in that fixed order. A failed reconciliation still collects
the commit-neutral satisfiability failures, then stops before the later
record-commit preparation report so one result cannot mix S-bound and R-bound
findings. Once reconciliation is green or absent, a red satisfiability result
runs the full report in inspection mode, which disables `push-prepare`'s
pending-approval auto-fold. It can then report the remaining R-bound
prerequisites together without moving `HEAD`;
it never asks the caller to repair one known problem merely to reveal another
on the next run. `--record-ref` stays optional and defaults to `HEAD`, matching
`check-doc-reconciliation.mjs`'s own default — the real flow commits the
substantive work as `<candidate>` first and the reconciliation record on top
as a later commit, which is where `HEAD` normally already points by the time
this driver runs (`--candidate` and `--record-ref` must therefore usually name
two DIFFERENT commits — see Layer 1b below for why). This is the fast path
over the per-layer commands below, not a
replacement for them — every step it runs is one of the same read-only
scripts documented layer by layer in this file, still runnable and still
documented individually for anyone who needs to run just one of them. **The
driver stops the instant every precondition is green: it prints the
`authorize-critical` command already filled in, and never executes it, signs
it, or clears any gate itself** — the human signature described under Layers
2+3 below is unchanged and is not something this driver can satisfy on a
human's behalf.

### Layer 1 — decide a push needs a signature at all

Governed by `gates.push_approval` in `pipeline.user.yaml`. In `signature`
mode, every push to a gated destination needs a detached Ed25519 proof, signed
with a private key that lives **outside the governed project checkout**, before
`git push` will be allowed through. This is intentional and load-bearing:
the agent is cryptographically incapable of producing this proof by design
(`docs/adr/0055-critical-human-proof-waiver.md`,
`docs/adr/0056-push-approval-mode.md`).

## Feature-branch checkpoint (no publication ceremony)

An off-machine backup of an active feature branch is not a publication. The
explicit, configuration-controlled checkpoint lane is available only when the
destination is in the governed project's exact `refs/heads/feat/` namespace, the
source is the same full feature ref, and the command names both the remote and
destination. Before it is used, the candidate commit must contain exactly one
short printable `Checkpoint-Intent: <reason>` trailer and the whole working
tree must be clean.

```
node "${PIPELINE_PLUGIN_ROOT}/scripts/push-init.mjs" --root <repo> --by <name> --remote origin --destination refs/heads/feat/<branch> --checkpoint
```

On success it prints the sole accepted `git push origin
refs/heads/feat/<branch>:refs/heads/feat/<branch>` form. Run that exact command
as a separate invocation. The guard independently rechecks the ref binding,
clean candidate, and committed intent, then appends a local attempted-delivery
record under the repository's Git common directory. This route does **not**
require fresh Verify/security evidence, marketplace synchronization, or a
release signature; it never permits force, deletion, implicit destinations, a
source/destination mismatch, or a dirty tree.

**The lane is an opt-in.** The guard classifies a push as a checkpoint only when
the project manifest carries `pushDestinationPolicy: { schema:
pipeline.push-destination-policy.v1, checkpointNamespace: refs/heads/feat/ }`;
without it every push is a protected publication that needs Verify and security
evidence. Both `push-init --checkpoint` and `push-prepare --checkpoint` check this
before any signing command is printed (`checkpoint-destination`), so no signature
is spent on a push the guard would refuse (PF-32). Adding the policy changes the
manifest, which the plan approval binds: approve the plan again afterwards (PF-33).

**The governed slice queue has a working copy and a handover copy.** A dispatch
binding, a queue amendment, a rollback, a cancel and every `slice-queue.mjs` verb
of an approved course write the working copy under the common Git directory, so
they never make the tree dirty and a branch switch never carries the queue along.
The tracked `specs/<feature>/slice-queue.json` is the handover copy for another
machine: `push-prepare` writes the working copy there and commits exactly that
path at the start of its run, when the tree is otherwise clean and no push
approval is outstanding for HEAD (the same gate as the push-approval fold). A
machine without a working copy reads the handover copy byte for byte. When the
handover copy changed (a pull) and the working copy did not, the handover copy is
used; when both changed, the working copy wins, `slice-queue.mjs validate` shows
`handoverConflict`, and `slice-queue.mjs import --take-handover` takes the
handover copy. The git hooks add no refusal for a stale handover copy.

**A tree dirty only with the Pipeline's own files** (a handover queue copy an older
build wrote, and a tree guard-override audit log an older build left; a current
build writes that log under the common Git directory) is named by every clean-tree
refusal together with
`node "${PIPELINE_PLUGIN_ROOT}/scripts/commit-pipeline-owned.mjs" --root <repo> --agent`,
which commits exactly those files and refuses if another tracked file is modified,
staged or deleted; an untracked foreign file is listed as `untouched` and left alone
(PF-31/PF-36/PF-40). The caller states who runs it: `--agent` (an agent session)
records the GIT-03 provenance pair, `--human` (a PO terminal commit) carries no
provenance trailers, and a call with neither is refused. The clean-tree checks
themselves stay strict.

**In `signature` mode a checkpoint also needs a commit-bound push signature**
(PUSHSIG, `lib/checkpoint-push-approval.mjs`): the git pre-push hook refuses it
with `CHECKPOINT-APPROVAL-STALE` until an approval for this exact commit, remote
and destination is recorded. An older installed `push-init.mjs` may still report
`checkpoint-ready` without saying so. Use the slim profile instead, after the
last commit (the signature binds HEAD; commit nothing afterwards):

```
node "${PIPELINE_PLUGIN_ROOT}/scripts/push-prepare.mjs" --by <name> --remote origin --destination refs/heads/feat/<branch> --checkpoint
```

It demands no Verify/security/Critic evidence and prints three steps: the PO's
one `authorize-critical --kind push` command (attended terminal; OpenSSL must be
on that terminal's PATH), the agent's `pipeline-state.mjs approve-push`, and the
exact `git -C <root> push origin <ref>:<ref>`. `approve-push` writes the
approval and the proof consumption to a private store under the Git common
directory and leaves the tree clean (D206); the checkpoint clean-tree check
still exempts exactly the tracked state path, for a repository that carries an
older tracked record.
A missing key directory is repaired once with `po-human-approval.mjs
set-po-key-directory --directory <the PO's key directory>` (agent-executable, no
signature). The `--by` name is stored once per machine and user by the PO, in
their own terminal:
`po-human-approval.mjs set-operator-label --label <name>`
keeps it in the machine-local configuration, never in a tracked file, and the
Pipeline start preflight shows it. It is attribution only (EL-36).

There is no fallback classification. `main`, configured protected refs,
release/stable refs, tags, force/deletion forms, unknown destinations, and a
missing, malformed, or future policy schema remain on the strict publication
path below, with all existing proof, candidate, marketplace, and release gates
unchanged.

### Layer 1b — reconcile the range against the decisions that govern it (agent work, before anything is signed)

If your project has explicitly adopted a project-local document-reconciliation
check, run that project's documented command here. The distributed plugin does
not assume that a consumer repository has this source-maintenance harness.

Run that project check before preparing a request, not after. Its policy should
fail when the range changed a path a project decision governs without an
exact-candidate reconciliation record. `--base` and `--candidate` (or their
equivalent in the project's tool) must be explicit, and every result should
repeat the resolved range: a reconciliation claim that does not say which
range it covers is not a claim.

Where the local check accepts `--record-ref`, it is deliberately a SEPARATE
ref from `--candidate`: a record naming candidate `<tip>` cannot live inside
`<tip>`'s own tree, because writing it changes that commit hash. The safe shape
is therefore: commit substantive work as `<tip>`, run the adopted check with
`--candidate <tip>`, resolve every finding, **commit the record last** as a
new descendant naming `<tip>`, then let `--record-ref` refer to that descendant.
The installed `push-init.mjs` follows this exact contract
(see above): it stopped inventing `--candidate` as the literal `HEAD` because
that collapsed both refs onto the same commit and made the check unsatisfiable
by construction. The format and this write-order rule are documented in the
record file itself.

Why this sits before the signature rather than in a checklist: the session that
prepares a push is routinely not the session that did the work, and a compact
sits between them more often than not. An obligation recorded in the handover
lasts one context window; one bound to a commit does not expire. What it buys is
that nobody can *skip* the question — it cannot establish that the answer was
given carefully.

### Layers 2+3 — prepare and sign the request, in one command (human-only; ADR-0061 port)

> **PHX-WP-PORT-ADR0061-AUTHORIZE-CRITICAL (2026-08-18):** the old two-step
> `prepare-critical`/`approve-critical` split described below this note used to
> be the only path. It had a demonstrated failure mode — a failed
> `prepare-critical` left a stale request on disk that a later, decoupled
> `approve-critical` then silently signed, because the two commands never bound
> to the same in-memory request. `authorize-critical` (ported from
> origin/main's ADR-0061, "one ceremony for every human gate" — not tracked on
> this branch, hence no link here; this
> repo's own port is recorded in
> [ADR-0074](adr/0074-port-authorize-critical-ceremony.md)) closes that gap by
> construction: it builds the request and signs *that exact object* inside one
> invocation, so nothing already sitting on disk can ever be the thing that
> gets signed. `prepare-critical`/`approve-critical` still exist in
> `po-human-approval.mjs` for scripted/two-step use, but this is now the
> command a session should hand the PO for push/deploy/publication approval.

**Run this FIRST, before anything below in this section**
(the installed `push-prepare.mjs` report): a single READ-ONLY report
that atomically checks a clean/unchanged working tree, canonical
candidate-bound `push`-mode Verify evidence, the push threat-model artifact, and the
critical-human-proof trust-anchor posture (including the exact
`external-key-directory-vs-committed-trustAnchors` membership check the next
section describes by hand) — all BEFORE the passphrase prompt, not
discovered one layer at a time by trial and error. Only once every check is
green does it print the fully-formed `authorize-critical` command below,
with a correct `--subject-sha256` already computed.

```
node "${PIPELINE_PLUGIN_ROOT}/scripts/push-prepare.mjs" \
  --by <name> --remote <remote> --destination refs/heads/<branch>
```

A red check names its own remedy; nothing below this line needs running
until the report is fully green.

**Freshness of the Verify and Security records, one verdict everywhere.** A record
is fresh when it is green and bound to the pushed commit. The same shared verdict
(`lib/evidence-freshness-codes.mjs`) is used by `push-prepare`, the push guard
(`hooks/guard-push.mjs`), the security completeness gate and the managed pre-push
hook, and each refusal carries a stable code next to its own message
(`EF-MISSING`, `EF-EXIT-NOT-ZERO`, `EF-STALE-COMMIT`, `EF-NOT-PUSH-BOUNDARY`). A
record bound to an EARLIER commit stays fresh across **evidence-only commits**:
`lib/evidence-carry-forward-reader.mjs` carries it when (1) every path changed
since the record's commit lies in the closed evidence set
(`specs/<feature>/evidence/**`, `audit-bundles/**`, `lifecycle.json`,
`result.md`, `project/push-threat-model.md`), (2) the hash of the tree outside the
set is equal at both commits, (3) the record's commit is an ancestor of the
pushed commit, and (4) for a Security record, a secret scan (gitleaks) of the
passed-over commits is clean; an unavailable scanner or a finding means the record
is not carried. Anything else, including a spec, plan, `project/guard-config.json` or
any source change, refuses as before, and the stale message then names the carry
reason (`[EF-STALE-COMMIT; carry-forward refused: PRODUCT-PATH-CHANGED]`). The
`push-prepare` report and the hook log name the passed-over commits. There is no
complete Critic carry-forward: a new correction candidate still needs its own
review. The one exception (PO decision of 2026-11-04, open question 2 of the ADR) is
the Critic evidence of an earlier reviewed commit R: it stays valid for a later
candidate C when R is an ancestor of C and every path changed between R and C is
administration or documentation (`lib/administration-documentation-paths.mjs`:
the record-only set, Markdown under `docs/` except `docs/adr/**`, READMEs inside the
documentation trees, `backlog/**`, the generated `lifecycle.json` and `result.md`,
`specs/<feature>/evidence/**`, `audit-bundles/<feature>/**`). Source, scripts,
configuration, schemas, tests, ADRs and the PRD, Spec and plan texts are content;
one content path anywhere in the range invalidates the evidence exactly as before.
The decision is `lib/critic-evidence-carry.mjs`; the private Critic and Verify
lifecycle receipt takes it, so the close gate and the push gate read the same
answer, and the `push-prepare` readback names the original reviewed commit and the
passed-over commits. The carry-forward of Verify and Security is active by default
(PO decision of 2026-11-04; ADR
`docs/adr/draft-authority-carry-forward-and-signed-reconcile-commit.md`).

```
node "${PIPELINE_PLUGIN_ROOT}/scripts/po-human-approval.mjs" authorize-critical \
  --repo-root <repo> --directory <external-po-dir> \
  --feature-id <featureId> \
  --plan <repo-relative-PRD-path> --spec <repo-relative-spec-path> \
  --kind push --subject-sha256 <hash> --expires-at <ISO-8601>
```

This is **one PO-run command, not two.** Unlike the old `prepare-critical`
step, `authorize-critical` is not agent-eligible even in design intent — it
reads the private key and prompts for the passphrase, so it belongs on the
approving human's terminal from the start (`po-approval-gate.mjs`, the
agent-facing control plane, deliberately cannot reach it at all — same as
`setup`/`approve`/`approve-critical`/`sign-intent`). The agent still
constructs the exact command and computes `--subject-sha256`; the PO copies
it, reads the disclosure (which states the action kind, candidate commit/tree,
subject digest, feature id and expiry, and explicitly what the approval does
*not* cover, before asking for the passphrase — ADR-0061 Decision 4), and
enters the OpenSSL passphrase. No typed `approve` is asked for: the passphrase
of the protected key is the one human act (`docs/po-human-approval.md`). That is
the entire human part.

**This signing step needs a real, attended terminal window — never an
in-session `!` route.** OpenSSL runs its own interactive passphrase prompt on
whatever process spawns it; a route with no controlling terminal (such as an
agent session's `!` command) has nowhere for that prompt to go, and the
failure it produces reads exactly like a rejected passphrase even though
nothing was mistyped (`pipeline.signing-requires-attended-terminal`,
`po-human-approval.mjs`). When handing over a command that reaches
`signIntentIntoProof` (`sign-intent`, `authorize-critical`), say explicitly
that it must run in a terminal window, not through the session.

**`--directory` has an optional environment fallback.** Every
`po-human-approval.mjs` subcommand accepts the approval directory from
`$PIPELINE_PO_APPROVAL_DIRECTORY` when `--directory` is not passed explicitly;
an explicit `--directory` always overrides it and behaves exactly as before.
Export the variable once in your shell profile so the ceremony stops requiring
this path to be retyped or re-located every time — the value itself is
machine-specific and must never be committed (`pipeline.user.yaml` is tracked,
and project instructions should forbid machine-specific absolute paths in
commits, docs, or prompts), so it belongs in shell configuration, never in the
governed repository.

**`--repo-root` must be a checkout that is clean including untracked files**
(`observeCleanCandidate`). A clean main checkout can satisfy this requirement;
use the candidate checkout that is actually clean, including untracked files.
`project/resume-hint.json` remains ignored and is not part of this observation.

**`--expires-at` is normalized, not rejected**, as long as `Date.parse` accepts
it — pass any parseable ISO-8601 timestamp; the command canonicalizes it to the
exact round-trip form before computing the digest.

Computing `--subject-sha256` correctly matters: it is
`criticalActionSubjectSha256({kind, candidate:{commit,tree}, subject})` from
`plugins/pipeline-core/lib/critical-action-approval-request.mjs`, and for
`kind: "push"` the exact bound `subject` shape (from
`authorizeRecordedPush` in `critical-action-authorization.mjs`) is
`{ sourceCommit, remote, destination, threatModel: { path, sha256 } }` where
`threatModel` is the fixed, project-relative `project/push-threat-model.md`
binding (`PUSH_THREAT_MODEL_DEFAULT_PATH` in `pipeline-state.mjs`) — the same
path in every project, including a consumer's, never a sprint-specific one.
If that file does not exist yet in the target project, create it first with:

```
node "${PIPELINE_PLUGIN_ROOT}/scripts/pipeline-state.mjs" materialize-push-threat-model
```

Takes no flags — run it from the project directory (or with
`CLAUDE_PROJECT_DIR` set); there is no `--dir` flag on this script.

which copies the plugin's shipped template into place (refuses if the file
already exists, since overwriting it would invalidate any push proof already
bound to its current bytes — move or remove it yourself first if you mean to
replace it). Compute the hash by **importing the real function** in a
throwaway script (`scratch/`, gitignored) — never hand-roll the hash. A wrong
hash fails closed at verification, it does not silently accept.

### Pushing after the feature close (candidate 16d)

`close-feature` clears the active feature and its plan authority from State. A push after the close is then bound to the **most
recently closed feature** (`closedFeatures`, the unique latest `closedAt`), and only a push: `push-prepare.mjs` and `push-init.mjs`
use its id, PRD path and the sibling `spec.md` to print the same `authorize-critical` command, and the proof is verified by
`approve-push` and by the push guard against that feature. The PRD and spec digests are taken from the files **in the push
candidate's own tree** (`git show <candidate>:<path>`), so the signature binds the exact bytes being pushed, and the closed
feature's `forCommit` must be an ancestor of the candidate. Anything missing, ambiguous or not an ancestor is refused exactly as
before. With an active feature nothing changes.

`authorize-critical` also accepts `--kind release-preflight` — the release
gate's consent, produced by the identical ceremony above (copy the command,
read the disclosure, enter the passphrase), never a further ritual. The
only difference from the `push` example: this kind adds an additive,
kind-agnostic `--subject <repo-relative path>` flag, so the confirmation
decodes the release version, base commit, lifecycle feature/manifest and
retention-policy digest instead of showing a bare hash
([ADR-0064](adr/0064-release-preflight-consent-reuses-the-uniform-approval-ceremony.md)
Decision 4). When `--subject` is supplied, `--subject-sha256` becomes
optional and derived from it.

```
node "${PIPELINE_PLUGIN_ROOT}/scripts/po-human-approval.mjs" authorize-critical \
  --repo-root <repo> --directory <external-po-dir> --feature-id <id> \
  --plan <repo-path> --spec <repo-path> \
  --kind release-preflight --subject <repo-path> --expires-at <ISO-8601>
```

`--subject` must be a **repository-relative path to a JSON preimage that is
gitignored but present** — never a tracked file. Building it (the
release-preflight consent-subject JSON `release-preflight-cli.mjs` itself
rebuilds and verifies against: `{schema, version, base, lifecycle,
retentionPolicySha256}`) must not dirty the tree before the human signs, so
it belongs under `/evidence/` (`.gitignore:39`), the same ignored-but-present
location every other pre-signature scratch artifact in this flow already
uses.

### Releasing a consumer project: a version tag (G20-42)

For a **consumer** project a release is a version tag `v<VERSION>` on a closed feature, and it includes the push (ADR-0090): the PO signs the design and then either a branch push or a release, so two signatures in all. The consumer mode of
`release-preflight-cli.mjs` is chosen from the project's shape (no Pipeline plugin manifests under `plugins/pipeline-core/`), never by a flag;
the Pipeline's own source release above is unchanged. It is the LAST step of the happy path, after the feature close:

1. `VERSION` is tracked (onboarding creates it as `0.1.0`; an older project runs `release-preflight-cli.mjs --init-version --root <root>`
   and commits the file). `RELEASE-NOTES.md` carries a `## v<VERSION>` entry naming the closed feature id, its title and the acceptance
   criteria met; the agent writes it with the feature, so the Critic reviews it and the Critic-bound push Verify carries it.
2. `node ${PIPELINE_PLUGIN_ROOT}/scripts/release-preflight-cli.mjs --root <root> --base <registered base commit> --lifecycle specs/<feature>/lifecycle.json`
   writes `evidence/release-preflight.json` only when the feature is in `closedFeatures`, the notes entry is committed, push-prepare's own
   Verify / Critic-bound Verify / security checks are green, and the candidate builds on `refs/remotes/origin/main` (a fast-forward, or the first push). Otherwise it exits 2 at the first missing step and prints `repair:` with the command that supplies it.
3. The PO approves the release once, through the `release-preflight` critical kind in the configured approval mode. In `chat` mode the run itself
   records the approval; in `signature` mode the command stops with `RPC-CONSUMER-PO-APPROVAL` and prints the PO's exact signing command for
   this subject, then runs again with `--proof-request`/`--proof`.
4. The agent runs the `nextActions` the command prints, in order: `git tag -a v<VERSION> -m "version tag" <commit>`; `git push origin HEAD:refs/heads/main` when the
   commit is not on origin's main yet (a signed release approval stands in for the push approval of exactly this commit, `authorizeReleaseIncludedPush`; Verify, Security and the other gates still run. In `chat` mode the printed `approve-push --by <name>` line comes first, with the name the human gives);
   the follow-up commit and its push, when the feature has a bundle; `git push origin refs/tags/v<VERSION>`. `hooks/guard-push.mjs` admits exactly that annotated tag at exactly that commit
   (`authorizeRecordedReleaseTag`) and refuses any other release tag, a lightweight tag, or one without the approval, naming the command above. The generated pre-push hook decides all three through the same predicates.

**The follow-up commit: the evidence reaches the repository after every signed push (C20E-AP, ADR-0090).** The approval signs the commit that carries
`audit-bundles/<feature>/<candidate>/`, so its proof cannot sit inside that commit, and the final Verify and Security records are produced after it. A release command adds them itself; after a push to a feature branch run the
`afterPush.followUp` command `push-prepare` printed (`scripts/audit-proof-followup.mjs --root <root> --remote <remote> --destination <ref>`). Either way the step adds, as NEW files only, the public proof objects of the approvals and the final records
(`final-verify`, `security-verdict`, each admitted only by the digest the close recorded for it) to the bundle's `proofs/` directory (numbering continues after everything already there) plus one list, `proofs/follow-up.json` or, for a later approved commit, `proofs/follow-up-NNN.json`, that binds them by digest to the
approved commit and to the bundle's candidate. `manifest.json` and `README.md` stay byte for byte, so the bundle's own `audit-bundle.mjs verify` still
passes and also checks the follow-up (`AB-FOLLOWUP`, `AB-DIGEST`, `AB-PROOF-INTENT`, `AB-PROOF-SIGNATURE`). Never a private key: a `chat` or waiver
approval is carried as an attribution record (kind, mode, time) and never as a proof. The step arms the commit of exactly those files (G20-66) and prints it with the push.
`hooks/guard-push.mjs` admits that push to the same destination without another approval ONLY for exactly one commit on top of the approved commit
(`authorizeAuditProofFollowUp`): the approved commit is the published tip of the destination, carries its recorded push approval for this remote and destination or a release approval with its annotated
tag, and the commit's diff only ADDS regular files under that one bundle's `proofs/`: the recorded public proofs, one list and records of a known schema bound to the approved history. Any other path, a changed
existing file, a second commit, a merge or an unpublished parent falls through to the full gate unchanged, and the follow-up commit itself carries no approval, so nothing can chain onto it. A project without a bundle sees the status `no-bundle` and no follow-up step.

### Source reader binding (Agent Pipeline source checkout only)

Release, tag, marketplace and publication preparation require fresh
`release`-mode Verify evidence with an empty omitted-suite set. An impacted
work, Critic, candidate or push artifact cannot be promoted into that proof.

The Agent Pipeline source release preflight also requires a current reader
binding. This source-only rule is selected from committed calibration at the
resolved base and candidate (the source-only project identity and Verify
configuration); an installed plugin or an
ordinary consumer with a documentation inventory does not acquire the rule.
The candidate must retain the committed checker, its protocol, the required
harness members, governance input, and capability inventory. The local checker
must be the exact candidate bytes before it runs, so a dirty deletion cannot
turn the rule off.

Close the reader work inside one final public-document block. At final
documentation state **Y**, phase one reads only the fixed public document set
and records cuts, file/line issues, or ordering concerns. Phase two receives
that same frozen document set, the immutable phase-one report, and the
inventory, governance input, and dedicated reader protocol, then records its
assessment. If either phase requires a
public-document change, make the change and start a fresh two-phase round for
the new final state. Commit the final phase reports and disposition, then add
the binding record as a record-only descendant **C**. Do not change a covered
document, the inventory, governance input, or reader protocol between Y and C.

Run this block through the installed `pipeline-core:reader-review` skill with
the release feature ID and frozen candidate. The skill owns the fresh-reader
dispatch, report/disposition paths, restart rule, and final checker invocation;
the release preflight only consumes its committed binding.

The release producer invokes the committed candidate checker for C before it
writes any preflight record. A pass proves only that committed evidence is
present and that its bound document/input hashes still equal Y. It does not
prove who read the documents, reader freshness, truthful provenance, or the
quality of the readers' judgment; it also does not defend against rewriting
the trusted source policy itself.

**Finding the right external directory:** more than one candidate directory
may exist on a machine (e.g. one per repo this Pipeline governs). Verify by
comparing that directory's `po-public.pem` SHA-256 against the governed
project's committed `project/critical-human-proof.json` → `trustAnchor.publicKeySha256`
— **never** by filesystem timestamps or guessing from directory naming. A
mismatch fails closed with `CRITICAL-PROOF-TRUST-ANCHOR-MISMATCH`; treat that
error as the check, not a surprise.

<details>
<summary>Superseded — the old two-step form (kept for reference; still callable, no longer the recommended path)</summary>

`prepare-critical` (agent-eligible by design, guard-blocked in practice —
`<external-po-dir>` sits outside the project root, so
`guard-lifecycle-ready.mjs`'s cross-repository-mutation check refuses the
write regardless of the script's own intent) wrote a public,
candidate-bound `request-critical-<kind>.json`; `approve-critical` then
separately read *whatever* file was sitting at that path and signed it. The
two commands never shared state beyond the filesystem, which is exactly what
made the stale-request failure mode possible: a failed `prepare-critical` left
the previous run's request on disk, and `approve-critical` signed it without
noticing the subject had changed — measured live in the 0.5.2 release
session, at the cost of a wasted signature. `authorize-critical` above
removes that failure mode by construction rather than by ordering, and
replaces this for ordinary use; the two-step form remains for any caller
that genuinely needs prepare and sign as separate steps (e.g. scripted
preparation with signing deferred to later).

```
node "${PIPELINE_PLUGIN_ROOT}/scripts/po-approval-gate.mjs" prepare-critical \
  --repo-root <repo> --directory <external-po-dir> \
  --feature-id <featureId> \
  --plan <repo-relative-PRD-path> --spec <repo-relative-spec-path> \
  --kind push --subject-sha256 <hash> --expires-at <ISO-8601>
node "${PIPELINE_PLUGIN_ROOT}/scripts/po-human-approval.mjs" approve-critical \
  --repo-root <repo> --directory <external-po-dir> --kind push
```

The sign step (`approve-critical`) reads the private key from
`<external-po-dir>` (passphrase-protected, `openssl genpkey -algorithm
ED25519 -aes-256-cbc`), signs the request, and writes
`proof-critical-<kind>.json`. It is intentionally human-only in the script's
own docstring — do not look for a way around it; there is not supposed to be
one.

</details>

### Ordering rule — the handover commit comes BEFORE the signature (interim workflow measure)

A signature binds one exact commit and tree (`--subject-sha256` is computed
over `{sourceCommit, remote, destination, threatModel}`, and `approve-push`
fails closed the instant the observed candidate's commit differs from what
the signature covers, `gitCandidate(dir).commit !== head.commit`). The
practical consequence: the handover/documentation commit for a release
**MUST** land before Layers 2-3 run, and **nothing MUST be committed between
signing and pushing** — including a documentation-only commit. Every commit
after signing, however small, voids the approval and costs another signing
ceremony (private key, passphrase, human ceremony, all over again).

This is a workflow rule, not a mechanism, and it is explicitly labelled as an
**interim measure**: the durable fix — an approval that survives a bounded,
declared change (e.g. a documented-in-advance handover-only commit) — is a
separate, unstarted design. Until that exists, sequence is the only
protection: finalize everything that will be committed, commit it, THEN
start Layer 2/3.

### The identical binding applies to `guard-human-override.mjs`'s general override ceremony

The installed `guard-human-override.mjs` CLI's `plan` /
`prepare-authorization` / `emit-signature-digest` / `authorize-by-signature`
chain is used to obtain a signed PO override for
an arbitrary guard denial (e.g. an edit to a protected path like
`.claude/settings.json`/`hooks.json`), not specifically a push — binds the
PO's signature to the repository's exact whole-tree HEAD (`{commit, tree}`
from `git rev-parse HEAD` / `git rev-parse HEAD^{tree}`) at `plan` time, the
same way `approve-push` does above. `authorize-by-signature` re-checks this
at arm time and refuses with `HGO-CANDIDATE-DRIFT` on any mismatch.

**This is stricter than the push-approval case above in one important way:
it is NOT limited to the operator's own commits.** Any commit landing on
HEAD before `authorize-by-signature` consumes the signature — including a
totally unrelated, concurrent background dispatch's commit that touches
different files entirely — invalidates the ceremony and forces
`refreeze-plan` plus a brand-new PO signature for the byte-identical edit
(live-reproduced 2026-08-30,
`backlog/items/2026-08-30-hgo-candidate-drift-invalidates-ceremony-on-any-concurrent-commit.md`).

**Why the binding stays whole-tree, not narrowed to the target path:** the
frozen plan also freezes a safety analysis of the specific override being
granted (`eligiblePaths`/`preview`/`denials`) that is never recomputed at
arm time, and `signedCandidate` is not only an internal freshness check — it
is baked directly into the PO's own Ed25519-signed intent. Narrowing what it
binds to would change what the PO is cryptographically attesting to, and
proving that only the target path's bytes can affect the frozen safety
analysis (no interaction via shared directory components, symlink
placement, or path classification elsewhere in the tree) is a security claim
that has not been verified — so the strict, whole-tree invariant is kept by
design rather than narrowed speculatively (see the code comment at the
`HGO-CANDIDATE-DRIFT` `fail()` site in `human-guard-override.mjs`).

**Practical mitigation, until a narrower binding is proven safe:**
- Treat an open HGO signature ceremony (between `plan` and
  `authorize-by-signature`) exactly like the push-approval ordering rule
  above: avoid committing anything yourself, and avoid launching or letting
  other concurrent dispatches/sessions land commits, while the ceremony is
  open.
- `guard-human-override.mjs plan` prints a best-effort ADVISORY on stderr
  naming this risk every time, plus a heightened one when `git worktree
  list` shows other worktrees present. That heightened signal is partial
  only — it does not detect a concurrent commit landing directly into the
  SAME shared checkout. Treat that as a risk for every governed project that
  permits concurrent work in one checkout.
- Seed the request, get the PO's signature, and consume it with
  `authorize-by-signature` as one uninterrupted sequence — do not interleave
  other work (including writing a briefing) between
  `prepare-for-signature`/`emit-signature-digest` and
  `authorize-by-signature`.

### Layer 4 — consume the proof into pipeline state (agent work)

```
node "${PIPELINE_PLUGIN_ROOT}/scripts/pipeline-state.mjs" approve-push \
  --by <name> --remote <remote> --destination refs/heads/<branch> \
  --proof-request <path-to-request-critical-push.json> \
  --proof-authority <path-to-trust-policy.json> \
  --proof <path-to-proof-critical-push.json> \
  [--action-event-out <repo-relative-path>]
```

`--destination` must match `^refs/heads/[A-Za-z0-9._/-]{1,200}$` — **tags
are structurally out of scope for this mechanism** (see Release addendum
below). The candidate commit/tree observed at run time must exactly match
what the signature was computed over, or this fails closed
(`gitCandidate(dir).commit !== head.commit`). This step is ordinary agent
work — no human action needed here beyond having already produced the proof.

`--action-event-out` is optional. When present, `approve-push` validates the
repo-relative target and constructs the closed event before mutating approval
state. It publishes the event only after physically reading back the durable
approval state and, when enabled, completing the existing external push-ledger
append. Omitting the option preserves the established approval path.

The emitted event is an observation, not an authority record: it neither
authorizes a push nor replaces the detached signature, pipeline state, or push
guards. Its closed payload omits the approving person, signer and key data,
reason text, remote, destination, and other target details. If publication
fails after approval became durable, the command reports the typed status
`source-complete/event-unavailable` and returns closed retry material for an
event-only retry. The durable approval remains in force and is not rolled back
or repeated merely to repair its observational event.

### Layer 5 — execute the push (dual-gated: Pipeline + Claude Code harness)

Once `approve-push` succeeds, the actual `git push` passes through
`guard-git.mjs`'s `GG-03`. **Since 0.5.4 this needs no second human act:** when
`GG-03` is the only matching rule and `authorizeRecordedPush` verifies the
recorded approval for this exact candidate, remote and destination ref, the
guard admits the push with no arming, no token and no typed phrase, and writes
an audit entry naming the authorization it relied on. A denial names the
returned `PUSH-PROOF-*` code. The push must write out its destination ref
(`HEAD:refs/heads/<branch>` or `<sha>:refs/heads/<branch>`); a `--force` or
`+refspec` push also matches `GG-01`/`GG-02` and still blocks, approval or not.

**Right after the push, record what the remote holds.** `push-prepare` prints the command as
`afterPush.command` (`scripts/publication-readback.mjs record`). It asks the remote itself and appends one
chained line to a private record under the Git directory, so it needs no commit and is safe after the freeze.
A Stop hook (`hooks/publication-readback-stop.mjs`) also tries this at the end of the turn, from Git's reflog of the
remote-tracking ref, for pushes of the last 24 hours; running both adds no second line. The hook is silent and cannot see a
remote without a fetch refspec, a repository with `core.logAllRefUpdates=false`, or a push whose reflog line a later
fetch has already covered, so the command stays the step to run. In a consumer project the next step is `afterPush.followUp`, the one evidence commit described under "Releasing a consumer project".
The record's `handoverLine` goes into the next handover you write anyway; never make a commit only for it.
`scripts/publication-readback.mjs inspect --root <repo>` reads the latest record in a later session.

**The Git transport credential is not the PO approval proof.** The proof
consumed in Layer 4 says the PO approved this candidate; whatever lets
`git push` reach the remote (an SSH key, a credential helper, a token) is the
repository's and the machine's own configuration, and the Pipeline never needs
to choose it. On a transport failure use the configured route only
(`git remote get-url <remote>`, `ssh -G <host>` for the configured
`identityfile`, `git config --get credential.helper`); never list a credential
store or guess key filenames, and if the configured route does not resolve it,
ask the PO one question with context before any further attempt
(`plugins/pipeline-core/skills/pipeline-start/references/push-approval.md`,
"Git transport credentials are not the PO approval proof").

**A recorded SSH key is named in the Layer-5 command (R-20).** When `push-init` recorded `--transport-kind ssh-key
--transport-reference <key file>` for the remote, the push line it prints is the one exact form `git -c
core.sshCommand="ssh -i <recorded key path> -o IdentitiesOnly=yes" push <remote> <source>:refs/heads/<branch>`;
hand it over unchanged. The push guard admits the identity only when it equals the recorded one (any other identity, an
unrecorded one or an extra override keeps the refusal, with a `GUARD-PUSH-SSH-IDENTITY-*` code and its repair), and the
push is still judged by the same approval and gates as the plain form. The identity is a transport choice, not the
approval proof.

**The push command's refspec must be the full `<source>:refs/heads/<branch>`
form**, matching what `approve-push` already recorded via its own
`--destination refs/heads/<branch>`. A bare branch name (`git push origin
<branch>`, no colon) leaves the push guard's own refspec parser unable to
populate a destination, and `authorizeRecordedPush` then fails its
input-validation guard and returns `PUSH-PROOF-INPUT-INVALID` — a code that
reads like "the recorded approval is malformed" but actually means "the push
command left its destination implicit." The identical push written as
`git push origin <branch>:refs/heads/<branch>` succeeds against the exact
same recorded approval
(`backlog/items/2026-08-09-bare-branch-name-in-git-push-fails-approval-with-a-misleading-code.md`).

The old route — the agent explains the command/reason/risk, the PO replies the
literal `OVERRIDE GG-03`, the agent arms
`PIPELINE_GUARD_OVERRIDE="GG-03|<token>|<reason>" git push ...` — remains for
every rule that has no signature route, and for a `GG-03` push with no approval.
Its token is no longer burned by an attempt that never ran: an arming is bound
to the exact command, the observed candidate and a lifetime, and a byte-identical
re-presentation at the same `HEAD` inside that lifetime is admitted as a retry.
That matters because the harness classifier and the remote both refuse *after*
the guard has already consumed the token — which cost two armings in the 0.5.3
release.

*Runner scope of this second gate:* the paragraphs below describe Claude Code's
own classifier. Codex and Antigravity have their own approval prompts and
sandboxes, which this document has not measured; on those runners a push that
the Pipeline admitted can still stop at the runner's prompt. Treat that as the
runner's gate, not as a Pipeline refusal, and ask the PO rather than editing
runner settings.

**Separately, and invisibly to the Pipeline**, Claude Code's own harness-level
"auto mode classifier" may refuse the actual `git push`/`git restore`
invocation regardless of Pipeline-side clearance — this is outside the
Pipeline's control or visibility, undiscoverable except by attempting the
exact command. This compounding is tracked as its own finding:
`backlog/items/2026-08-07-push-release-flow-unusable-for-third-party-adopters.md`.

**Resolved for `git push` on 2026-08-16 (PO decision):** `.claude/settings.json`
now carries a single narrow `permissions.allow` entry, `Bash(git push *)`, so
the Pipeline's own hook chain is the authority for a push rather than being
overruled by a second gate that adds nothing to it. This is safe for a checked
reason, not an optimistic one, and the layer actually doing the checking for an
ordinary branch push is **not** `GG-03`: `GG-01`/`GG-02` (`guard-git.mjs`)
still block every `--force` and `+refspec` push unconditionally, approval or
not, but `GG-03` matches only a `--delete`/`-d`/`:refspec` deletion or
overwrite of `main`/`master` — it is never even evaluated for an ordinary
push to a feature branch, so its signed-push admission route (reachable only
when `GG-03` is the sole matching rule) is correspondingly unreachable there
too, and `guard-git.mjs` simply lets such a push through. What actually
enforces the recorded push approval for an ordinary push is a separate hook,
`guard-push.mjs`, which runs after `guard-git.mjs`: its approval check
requires, under `gates.push.approval: "required"`, that
the recorded approval's `forCommit` (read through the private approval store; the legacy `state.pushApproval.lastApproved` is the fallback) equal the pushed source commit
and that `authorizeRecordedPush` independently verify the recorded approval
for this exact candidate, remote and destination ref; a failure there is
reported under `gates.push.mode`. The entry deliberately covers `git push`
alone — never `git *` — so no other command gains anything.

Two things about that change are worth keeping. First, `git restore` is **not**
covered and can still be refused this way; the fallback below still applies to
it. Second, and more instructive: **an agent cannot make this change itself.**
The dispatch that was briefed to add the entry had its edit to
`.claude/settings.json` refused by the classifier it was about to relax
("Permission for this action was denied by the Claude Code auto mode
classifier"), and correctly stopped rather than seeking an override. The layer
is self-sealing — a human must edit the file. When any classifier refusal fires
for something not covered by an allow entry, the resolution remains the PO
running the identical, already-Pipeline-authorized command in their own
terminal.

### Layer 6 — the GitHub repository ruleset (outside the project checkout, discovered by rejection)

Everything above can pass and the remote can still refuse. `main` is covered by
the repository ruleset `protect-main` (`gh api
repos/<owner>/<repo>/rules/branches/main` lists what actually applies to a ref).
It currently enforces `deletion` and `non_fast_forward` — both deliberate, both
aligned with the governed project's own hard rules. A project may also enforce
`required_status_checks` on context `verify`, with `bypass_actors: []` and
`current_user_can_bypass: "never"`. In practice: nothing reaches `main` while
that check is red.

It also carried `required_linear_history` until the v0.5.3 release, where that
rule rejected the push with `GH013` because the candidate contained the
Guard-Maintenance-Window worktree merge (`8bc5ceb`). That is a structural
conflict, not a one-off: the Pipeline's own `isolation: worktree` dispatch flow
produces merge commits, and the two ways to linearize a candidate are both
closed here — rebase/force-push is forbidden outright, and squashing destroys the
per-commit granularity that candidate binding, signatures and Critic reviews all
depend on. The PO's decision was to drop the rule permanently:

```
gh api repos/<owner>/<repo>/rulesets/<id> --method PUT --input <ruleset.json>
```

with `rules` reduced to `deletion` and `non_fast_forward`. Merge commits on
`main` still carry a known internal cost — they break the Codex Critic isolation
fixture (`backlog/items/2026-08-07-codex-critic-isolation-fixture-rejects-merge-commit-head.md`)
— but that is a Pipeline-side problem to fix on its own terms, not something a
branch rule was ever going to solve.

**Check this layer before starting a release**, not after the push: one
read-only `gh api …/rules/branches/main` call costs nothing and is the only way
to see it.

## Release addendum — tag + GitHub release

`approve-push`'s destination regex only ever matches `refs/heads/*`, so a
`git push origin <tag>` is refused (`PUSH-PROOF-INPUT-INVALID`) no matter how
it's signed. The working path used for `v0.5.2` was `gh release create`,
which is **not intercepted by any push guard** (it calls the GitHub API
directly, not `git push`) and creates both the remote tag and the GitHub
release in one step:

```
gh release create <tag> --target <sha> --title <title> --notes <notes>
```

This is agent-executable only after a separate, action-bound PO authority has
explicitly approved this `gh release create` action, including creation of its
remote tag and GitHub release for `<tag>` at `<sha>`, and once `main` (or
whatever ref
`<sha>` lives on) is already correctly published. It does not itself need a
`push`-kind proof, because it structurally isn't one.

**Pin the build a rollout names.** Every source update during one approved
change is a new build, so a team that must reproduce a run needs one fixed
build. A rollout names the exact plugin version, including its build suffix,
and that version is installed unchanged for the whole change. A build taken
mid-change is a development candidate and is never the release evidence.

## Machine-readable runbook of this flow

The layers below are also available as a generated, machine-readable runbook,
`runbooks/push-path.v1.json` in the plugin (next to the runbooks of the start,
plan, implement and close paths and their `index.v1.json`). It is generated by
`scripts/generate-runbook.mjs` from the command tables, never written by hand,
and a Verify suite fails when a command, flag or step changes without the
runbook being regenerated. The first call of a standard command (the start
preflight, `pipeline-state.mjs inspect` and `submit-plan`, the close
coordinator's `drive`, `push-prepare.mjs` and `push-init.mjs`) returns a typed
`runbook` field `{ path, digest, step }` that names the runbook of its path and
the step the command is; it appears once per session and path, and always on a
refusal. The field is additive: every other result field is unchanged.

## Quick reference — who runs each layer

| Layer | Step | Runs as |
|---|---|---|
| — | `push-init.mjs --root … --by … --remote … --destination … [--base … --candidate … [--record-ref …]]` — fast path chaining 1b through the readiness check; stops at the signature | Agent |
| 1 | Policy already set in `pipeline.user.yaml` | n/a (config, not a per-push action) |
| 1b | `check-doc-reconciliation.mjs --base … --candidate …` | Agent |
| 2+3 | `authorize-critical` (prepare + sign, one invocation) | **PO only** — one command, `approve`, passphrase. The agent constructs the command and computes `--subject-sha256`. |
| 4 | `pipeline-state.mjs approve-push` | Agent |
| 5a | `git push` (non-main, proof valid) | Agent, subject to the harness classifier |
| 5b | `git push` to `main`/protected (GG-03) | Agent — the verified approval *is* the confirmation; no `OVERRIDE GG-03`. Still subject to the harness classifier. |
| 5c | `push-prepare.mjs --close` (alone, no other flag) — the last step after a signed push: folds a LEGACY tracked push-approval record into one local commit once the remote is proven to hold the signed commit (D161); a record written by the current `approve-push` is private (D206) and leaves nothing to fold | Agent |
| 6 | GitHub repository ruleset on the target ref | Repo admin (PO); agent can read it, not change it without an explicit decision |
| 7 | `gh release create` (tag + release) | Agent |

The old rows 2 and 3 (`prepare-critical`, then `approve-critical`) and the old
row 5b (`OVERRIDE GG-03` plus an armed token) are retained above as the
superseded shape: still supported, no longer the human's path.

Layer 2+3's signature and the harness classifier's block are the two points in
this flow that are not resolvable by the agent under any configuration —
everything else above them is either config (layer 1) or, per the open
finding this document is a partial remediation for, a candidate for
narrowing.

**Two ordering facts, both learned by being burned:**

- A harness-classifier denial arrives *after* `guard-git.mjs` has already
  consumed the one-time `GG-03` token. The token is spent, the push did not
  happen, and the retry needs a fresh token. Do not assume a blocked command
  left the ledger untouched — read `agent-pipeline/guard-override.log.jsonl`
  under the repository's common Git directory (`git rev-parse --git-common-dir`).
- **Where the approval lives (D206, supersedes D161).** `approve-push` (and the
  feature-package reconcile approval) writes the approval record and the proof
  consumption to a private store under the Git common directory,
  `<git common dir>/agent-pipeline/critical-approvals/` (`approvals/<kind>/` and
  `consumed/<proofSha256>.json`, mode 0700/0600, exclusive writes), **not** into
  the tracked `project/pipeline-state.json`. The tree stays clean after the
  approval, nothing has to be reset by hand, and a reset of the state file can no
  longer drop the replay entry. Every gate -- `guard-push`, the generated pre-push
  hook, `push-init`, `push-prepare`, the checkpoint check -- reads the approval
  through that store (`withPrivateCriticalApprovals` in
  `lib/critical-action-authorization.mjs`); a record still present in the tracked
  state is only a legacy fallback and the private record wins when both exist. A
  proof already consumed in the private store, in the legacy tracked list or in
  the external push ledger is refused as a replay. **Still: commit nothing
  between `approve-push` and the push** -- every commit moves `HEAD` past the
  `forCommit` the signature names and voids the approval; Verify has to run
  *before* the approval. The one exception is the action-local `gates.push_approval:
  chat` ceremony (a `pendingPushChallenge` is in the tracked state): it still
  writes the tracked record too, because the Source-owned state-push authority
  observes exactly that write.
- **The fold (NVA-PUSHFOLD-1 / NVA-CF-PUSHFOLD / D161) is legacy only.** A new
  record is never in the working tree, so there is nothing to fold and no
  `pendingAuditWrite` hint is set for it. `push-prepare.mjs` (and `--close`) keep
  folding a LEGACY pending tracked record exactly as before: the state file is
  the sole dirty path, `pendingAuditWrite` is `true`, `HEAD` has moved past
  `forCommit` (or, at close, a bounded read-only `git ls-remote` shows the remote
  holds `forCommit` at the record's destination); otherwise it refuses and writes
  nothing. The rest of this item describes that legacy shape. This is finding 7c of
  `backlog/items/2026-08-07-push-release-flow-unusable-for-third-party-adopters.md`;
  as of NVA-PUSHFOLD-1
  (`backlog/items/2026-08-26-push-approval-record-always-trails-the-signed-commit.md`,
  PO decision 2026-08-29) it is a self-limiting lag, not a manual chore:
  `pushPrepareReport()` now runs `foldPendingPushApprovalWrite()` at the very
  start of its own run, BEFORE evaluating any precondition (including
  `checkWorkingTreeClean`) that assumes a clean tree. When the resolved state
  file is the SOLE dirty path in the working tree, it clears the upfront hint
  below and commits the file; any other dirty path alongside it, or a dirty
  tree that isn't this exact file, is left completely untouched, and every
  precondition below behaves exactly as before. Until that next run happens,
  a session on a different machine that only pulled the pushed commit has no
  way to see this pending record yet (nothing about it can be part of the
  push itself -- see the backlog item for why); the record itself carries the
  upfront, immediately-visible hint that closes that gap locally in the
  meantime: `pushApproval.lastApproved.pendingAuditWrite: true` is stamped by
  `approve-push` onto its own write, and is only ever `true` while genuinely
  uncommitted -- the fold clears it to `false` the moment it actually lands
  in a commit, so it is never stale.

Whatever replaces this flow is bound by
[ADR-0061](adr/0061-uniform-human-approval-ceremony.md): three human acts, the
same three for every gate.
