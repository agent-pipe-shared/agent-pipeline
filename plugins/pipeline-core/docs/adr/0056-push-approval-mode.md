# ADR-0056: the push gate stays; how a human clears it becomes a configured mode

> Agent-Pipeline · Sprint Nova · as of 2026-08-06

**Status:** accepted · **Basis:** PO instruction, 2026-08-06 — *"das push Gate
grundsätzlich ja aber die externe Signierung muss konfigurierbar sein also entweder
human gate per chat oder harte Freigabe extern mit Signatur und das per
pipeline.user.yaml oder so konfiguriert"*. **Refines** [ADR-0055](0055-critical-human-proof-waiver.md).

**Governs:** pipeline.user.yaml, project/critical-human-proof.json, project/pipeline-state.json, plugins/pipeline-core/hooks/guard-push.mjs

## Context

[ADR-0055](0055-critical-human-proof-waiver.md) gave the Ed25519 gate an off-switch,
but got two things wrong for what the PO actually wanted.

**It was a switch, not a mode.** `waivedKinds` reads as "the gate is off here", when
the real choice is *which kind of human clearance* is demanded. The gate is not being
turned off in either setting — a human still clears every push, bound to the exact
candidate commit. What changes is whether that clearance is a detached cryptographic
proof or an in-session act.

**It lived in the wrong file.** `project/critical-human-proof.json` is an internal
policy artifact. ADR-0055's own rejected-alternatives section argued against
`pipeline.user.yaml` on the grounds that projecting a single setting would need new
plumbing. That reasoning optimised for implementation cost over the operator, and the
PO overruled it: the setting belongs in the source of truth the operator actually
edits.

## Decision

### 1. `gates.push_approval` in `pipeline.user.yaml`

```yaml
gates:
  claude_md_max_lines: 200
  dev_plan: "blocking"
  push: "blocking"
  push_approval: "signature"   # or "chat"; optional, default "signature"
  security: "blocking"
```

`gates.push` decides **whether** the push gate blocks. `gates.push_approval` decides
**how a human clears it**. Two separate questions, two separate settings; conflating
them is what made ADR-0055 necessary in the first place.

- **`signature`** — a detached Ed25519 proof, private key outside the repository,
  verified against an externally configured trust anchor. The agent can construct the
  intent; it cannot produce the proof.
- **`chat`** — the human clears the gate in-session by recording the approval
  themselves. No key, no ceremony.

### 2. `signature` is the default, and every failure resolves to it

Absent file, absent key, unparseable YAML, an unrecognised value, a symlinked source:
all mean `signature`. A gate whose configuration cannot be read sits at its strongest
setting, never its weakest. The key is optional in the schema so a
`pipeline.user.yaml` written before this ADR stays valid and keeps the strong default.

### 3. What `chat` does NOT relax

The mode changes exactly one thing. Everything else holds identically:

- the approval is still bound to the **exact candidate commit** — it never carries to
  the next one;
- the approval is still **attributed** (`--by`);
- Verify and Security evidence must still be green and candidate-bound;
- the record still **says what backed it** (`criticalProofWaiver` with
  `mode: "chat"` and its source), so a chat-cleared push is never byte-identical to a
  proof-backed one.

### 4. What `chat` honestly is, stated plainly

**It is an attribution record, not proof of a human.** In `signature` mode the agent
is cryptographically incapable of producing the clearance. In `chat` mode it is not —
the only thing separating a genuine clearance from a fabricated one is that the human
runs the approval command. This is a real and deliberate weakening, chosen for
ergonomics, and it is written into the record rather than glossed. Anyone reading
`mode: "chat"` in the state should read it as "a human said yes here", not as "a human
was proven present".

Be precise about what it still buys, because "weaker" is not "absent" (PO, 2026-08-06):
even in `chat` the clearance must **exist** — the agent cannot simply proceed without one,
and the record is still commit-bound, attributed and self-declaring. What `chat` no longer
resists is *intent*. It protects against forgetting the gate, working out of order, or
pushing a stale candidate; it does not protect against an agent that deliberately records
a clearance the human never gave. That is a violation, not a bypass, and it is the risk
the soft configuration knowingly accepts.

### 5. For `push`, the source wins; a contradiction fails closed

`pipeline.user.yaml` is the operator-facing control for `push`. A policy-file waiver
for `push` alongside a source whose mode could not be established as `chat` is an
ambiguous configuration and is refused with `CRITICAL-PROOF-MODE-CONFLICT` rather than
resolved by precedence — two files disagreeing about a gate's strength is exactly the
class of defect ADR-0054 was written about, one level up. The conflict is not scoped to
an *explicit* `signature` value only: it fires for every source value except `default`
(no file, or a file without the key — the one case where the source genuinely has no
opinion) — that is, for an explicit `signature`, and equally for `uncommitted`,
`unsafe`, `invalid`, and `unreadable`, since each of those means "could not be
established as `chat`," which is exactly the ambiguity this rule exists to refuse.
Enumerating the one safe value (`default`) rather than the unsafe ones is what makes a
future source value fail closed by default (T4 Critic finding; see also `readGateApprovalMode()`'s
own `source` values in `plugins/pipeline-core/lib/critical-human-proof-policy.mjs`).

`deploy` and `publication` keep ADR-0055's policy-file waiver: they have no
`pipeline.user.yaml` key, and inventing two more would widen the operator surface
without a request for it.

### 6. Read directly, not projected

The policy module reads `pipeline.user.yaml` itself. `gates` is **not** one of the V3
compiler's owned keys — the manifest's gate block is hand-maintained — so projecting
this one setting would mean extending the frozen owned-keys contract for it, and would
then need ADR-0054's tier-agreement treatment as well. Direct read, one source, no
second copy to drift.

### 7. `signature` becomes usable: an attested action is allowed, on both routes

Added 2026-08-06, on the PO's requirement that "every session must be able to push, on
every branch and on `main`, when the human clears it — by signature or by chat,
depending on the config."

The mode as originally shipped could not do that. `signature` reached a branch in
`guard-push.mjs` that refused **every** agent-issued push and pointed at the fixed
publication executor, which is a release path an ordinary feature branch has no business
entering. `main` was refused even earlier, by a separate boundary that fires before the
manifest is read at all. So the strong mode did not mean "a session can push what the
human signed"; it meant "no session can ever push", and the only way to work was to pick
the weaker mode.

Both routes now admit exactly one thing. **Not a record — a verified signature.**

`guard-push` rebuilds, from what it can observe about the push actually taking place, the
subject digest the key holder signed: the candidate commit, the candidate tree, the
remote, the destination ref, and the **current bytes** of the bound threat model. It
rebuilds the approval intent around that action — which draws in the plan/spec authority
— and checks the detached Ed25519 signature against a `trustAnchor` committed in
`project/critical-human-proof.json`. Redirect the remote, retarget the ref, push a
different tree, let the proof expire, or edit the threat model after approval, and the
signature stops matching.

**Why a committed anchor and not the state record.** `pushApproval.lastApproved` already
names the commit, the remote and the destination, so believing it looks sufficient. It is
not: `project/pipeline-state.json` is a mutable working-tree file. `guard-lifecycle-ready`
refuses an agent's Edit and Write to it, but a guard is not a signature — and a permission
built on that record would have turned `signature` into `chat` with nobody changing a
setting, which is the exact self-weakening this sprint's T2–T5 Critic rounds were spent
closing one module over. The anchor lives in the policy file because that file is
gate-strength protected (GS-2), so the agent can reach it through neither the write lane
nor the shell lane. It is public data — a key reference and a public key's digest — so
committing it costs nothing.

**`main` is not special-cased, and its boundary is not moved.** The destination ref is
part of what is signed, so `main` needs no separate permission. The boundary stays eager,
because it applies to a repository with no manifest and no push gate at all; deferring it
to the gate section would hand every ungoverned checkout a free push to `main`. Its
exception is deliberately *narrower* than the rule it excepts: only the explicit
`…:refs/heads/main` form is admitted. `git push origin main`, whose destination comes from
remote configuration rather than the command, stays refused — an attestation names a ref,
and a command that does not name one cannot be matched against it without guessing. The
publication executor keeps its exclusive claim on exact-candidate publication authority,
and the anonymous-public delivery path refuses `main` independently.

**The release route is in scope, not a sequel.** `checkDeployApprovals` matched a recorded
approval on `forArtifact`/`forEnvironment`/`!usedAt` and never read `criticalProof` at all.
Where a project demands a proof for `deploy`, the strongest thing that path could say
about an approval was that somebody had written one down. The same rebuild-and-verify now
applies over that route's own signed subject. An unreadable policy fails closed there,
unlike the state file beside it: a broken state file is a local accident and warns, a
policy whose strength cannot be read is a gate of unknown strength.

**What this does not claim.** The private key is what protects the action. Nothing here
defends against an operator who signs the wrong thing, and none of it applies in `chat`
mode or under an ADR-0055 waiver, where a recorded approval is an attribution and decision
4 above stands unchanged.

**Two tightenings, and one workflow change.** A `deploy` approval is now bound to the
commit it was approved for; it previously survived arbitrary later commits. And an approval
recorded before this decision carries a digest but no proof object, so it cannot authorize
a raw push — it must be re-recorded.

**What a project must do to use it.** Add `trustAnchor: {keyReference, publicKeySha256}`
to `project/critical-human-proof.json`, matching the external `trust-policy.json`. Without
it the route is simply unavailable (`PUSH-PROOF-TRUST-ANCHOR-MISSING`), never open. Because
the file is GS-2 protected, this is an operator action performed outside an agent session —
by design.

**The anchor is read from the governing session, not from the pushed repository.** Stated
because the first implementation did the opposite and it was a blocker (T6 Critic, F1).
The whole justification above is that the policy file is GS-2 protected — but GS-2 matches
an exact repository-relative path against the *session* root, so `<root>/sub/project/…` is
not a gate-strength path at all, and an agent able to create a nested repository could mint
its own anchor and have the guard verify it. Measured, not theorised: the fixtures exited 0.
This does not forbid a cross-repository push; it requires that one carry a signature under
the **governing** project's key, over the target's candidate. The same rule applies to the
proof waiver and to the deploy policy — otherwise the pushed repository would decide
whether it needs a proof at all.

**Availability consequence, and it lands on `deploy` first.** A project that lists `deploy`
in `requiredKinds` without an ADR-0055 waiver will find **every** deploy-triggering push
refused with `DEPLOY-PROOF-TRUST-ANCHOR-MISSING` until an operator commits the anchor. This
is fail-closed, not a weakening, but it is an availability break that arrives at push time,
and it is stated here because the anchor requirement was originally documented only for the
push route (T6 Critic, F3). A project not ready to install an anchor should record the
ADR-0055 waiver deliberately rather than discovering the gate at the worst moment.

## Consequences

**Positive.** The operator sets this where they already set everything else, in one
word, and both settings keep a real human gate. The strong default survives an
unconfigured, misconfigured or damaged source. The weaker mode is self-declaring in
the durable record.

**Negative.** `chat` is genuinely weaker and a reader must know what it means — hence
decision 4 being explicit rather than diplomatic. The setting is read directly rather
than compiled, so it is one more file the guard consults at runtime; that is accepted
because the alternative is a projected copy that can go stale, which is the failure
this sprint has already paid for twice.

## Rejected alternatives

- **Keep `waivedKinds` as the only control.** Rejected by the PO: it is an internal
  artifact, and "waiver" frames a mode choice as an exception.
- **Drop to `gates.push.approval: standing-approved` for the soft mode.** Rejected:
  that removes the human gate entirely. The PO asked for a *human gate per chat*, not
  for no gate.
- **Project the setting into the compiled manifest.** Rejected for now, per decision 6.
- **Let `chat` mean "the agent asks and records the answer".** Rejected: the agent
  would control both sides of its own gate, which is not a gate. The human must
  perform the recording act.

## Follow-up

- `deploy` and `publication` have no source-of-truth mode. If an operator ever asks
  for one, the shape is already proven here.
- **Extended, 2026-08-11 (PO instruction, verbatim): "jetzt als Implementierung
  umsetzen auch gerne mit der selben Schlüssel Ed vs Chat Logik"** — build P-AC-08's
  missing `feature-package-reconcile` approval wiring now, reusing the same key
  (the committed `trustAnchor` in `project/critical-human-proof.json`, unchanged
  and un-widened — this repository already has one) and the same signature/chat
  mode shape this ADR proves. This is exactly the case decision 7's Follow-up
  bullet above anticipated for `deploy`/`publication`, now asked for a fifth
  action kind. **Decided: a new `gates.reconcile_approval` key**, same shape as
  `gates.push_approval` (`"signature"` default, `"chat"` alternative, same
  fail-closed-on-unparseable/uncommitted/symlinked rules) — not an overload of
  `gates.push_approval` itself, because reconcile and push are different actions
  an operator may reasonably want different modes for, and decision 5's "the
  source wins, a contradiction fails closed" logic is written in terms of one
  action kind owning one key. `feature-package-reconcile`'s approval gate
  (`deps.featurePackageReconcileApproval` in `scripts/pipeline-state.mjs`) is
  its own always-on dependency injection point, not routed through
  `criticalProofWaiverFor`/`CRITICAL_ACTION_KINDS` at all today — so this does
  not require adding a kind to `project/critical-human-proof.json`'s
  `requiredKinds` (a kernel-path edit, GMW-gated); it only reads that file's
  already-public, already-committed `trustAnchor`, unchanged. Scoped to
  `feature-package-reconcile` only. `continuity-authority-revision-apply`'s
  identical `deps.authorityRevisionApproval` gap is a separate criterion's
  problem, explicitly not touched by this amendment.
- The `chat` mode makes a session-level attestation plausible (a signed session
  transcript reference, say). Not built, not needed for the ask.
- **Closed, from the T5 Critic (F4), 2026-08-18.** Decision 5 used to describe the
  conflict rule as "a policy-file waiver alongside an explicit `signature` in the
  source", narrower than the implementation, which refuses whenever the mode could not
  be *established* — every source except `default`. Decision 5's prose now states the
  full trigger set explicitly (backlog:
  2026-08-18-adr-0056-conflict-scope-text-narrower-than-code.md).
- `publication` keeps its own external-verification route through the fixed executor and
  was not brought onto decision 7's rebuild-and-verify. It is not weaker for it — the
  executor verifies externally at consumption — but the two now differ in shape, and one
  shape would be better than two.

## Correction — 2026-08-16: the trust anchor is a SET, and this repository's is empty

This ADR says in three places that the committed `trustAnchor` is a single key and is
"unchanged and un-widened". Both halves have since stopped being true for this
repository, and the ADR is corrected here rather than left to read as current.

**What changed.** `project/critical-human-proof.json` was migrated from schema
`pipeline.critical-human-proof-policy.v1` (one `trustAnchor` object) to `.v3`
(`trustAnchors`, a SET), with the set left **empty**. The installed plugin build already
implements v3: `verifyAgainstTrustAnchors` has exactly two postures — an absent or empty
set means "any well-formed Ed25519 key may sign", and a non-empty set enforces membership
by BOTH `keyReference` and `publicKeySha256`, a lone v1/v2 anchor being wrapped as a set
of one. The migration is therefore a data change only; no plugin code moved.

**Why.** The trust anchor had been rotated on 2026-08-11 to a key that exists on only one
of the two machines this repository runs on, which made every signature step —
`feature-package-reconcile`, the Guard Maintenance Window, and the push approval itself —
unsatisfiable on the other. Pinning per-machine keys instead would have required editing
this very policy file for every new machine, and that file is gate-strength-protected, so
the fix for "I cannot sign" would itself have needed a signature.

**What this does and does not weaken, stated plainly, because decision 4 sets the
precedent for saying so.** The detached-proof requirement is untouched: a push still needs
a real Ed25519 proof over the intent, verified cryptographically. What is gone is the
*identity* pinning — the proof no longer has to come from one named key.

That is deliberate and it is not a hole, because **this guard family bounds agents, not
humans.** An agent still cannot produce the clearance: the proof file must live at an
absolute path strictly outside the repository root, and `GUARD-CROSS-REPO-MUTATION`
refuses an agent every write there. A human with access to the machine could always
change any file, guard or no guard — protecting against that was never this system's job,
and the PO has now said so twice, here and in rejecting
`backlog/items/2026-08-10-guard-testpath-not-kernel-protected-like-its-sibling.md` on the
same reasoning.

**Two operational consequences, measured rather than assumed:**

1. `pipeline-state.mjs` gates only on the singular `policy.trustAnchor`, in the installed
   build as well as the repository copy. Under a v3 document that field is `null`, so its
   approval-time anchor check silently stops applying and enforcement moves entirely to
   the guard's own verify path. Not a hole — the guard still enforces the set — but the
   failure moves from approval time to push time, which is exactly the late-discovery
   problem that check's own comment says it exists to prevent.
2. The repository-local `lib/critical-human-proof-policy.mjs` does not know v3 at all and
   returns `CRITICAL-PROOF-POLICY-INVALID` for the migrated document, fail-closed.
   Ceremonies must therefore run the installed plugin's copy of `pipeline-state.mjs`, not
   the repository's, until the branch takes the v3 library. The PO's decision is to wait
   for the next 0.5.5 candidate rather than port it here.

**Authority.** PO decision and PO-executed edit, 2026-08-16 (`0d3d9bcc`). Recorded by the
Elephant of the same session; the ADR's own decisions 1-7 are otherwise unchanged.

## Addendum 2026-11-28 (0.7.0 reconciliation)

The Correction of 2026-08-16 says the committed trust-anchor set is left **empty**, that the repository-local
`lib/critical-human-proof-policy.mjs` "does not know v3 at all", and that the PO waits for the next 0.5.5 candidate
rather than porting it. None of that holds at 0.7.0. `plugins/pipeline-core/lib/critical-human-proof-policy.mjs` reads
`trustAnchors` and `waivedKinds`, and `project/critical-human-proof.json` is
`pipeline.critical-human-proof-policy.v3` with one anchor (`keyReference` `local-po-key`) and an empty `waivedKinds`.
The two "operational consequences" and the 0.5.5 wait are therefore closed.

## Addendum 2026-11-28 (candidate 70): one closing signature for acceptance and the close's own delivery push

**Authority.** PO decision 2026-11-28 (toil scan T1, `specs/sprint-alfred-epic/plans/c70/toil-scan-2026-11-28.md`): "if the two ceremonies are merged, then as one signature on the accepted candidate", with the condition that the hook and the ceremony make the PO actively test, check and release the result at the moment the signature is presented. Design: `specs/sprint-alfred-epic/plans/c70/designs/design-t1-one-closing-signature.md`. Register entry: `docs/state.md`, 2026-11-28. Nothing is built by this addendum; the build is three protected-route slices (predicate, enforcement, ceremony).

**What changes.** Decision 3 says an approval is bound to the exact candidate commit and "never carries to the next one". In `signature` mode only, ONE exception is admitted: a `critical-action` push intent signed at the product-acceptance stop of the one-shot close ([ADR-0106](0106-product-acceptance-in-signature-mode-is-a-signed-proof.md)) over the accepted candidate A also authorizes the push of a later commit H, when every commit in A..H is a close-own follow-up of that same feature. It is the product acceptance first and a push authorization second: the card's purpose line reads "Signing means: I tested this result and accept it, and it may be pushed."

**What the one signature binds.** The candidate `{A, tree}`, an expiry, the remote and destination, the committed threat model, and the acceptance subject: the feature id, the open checks, the agent's started note (labelled as the agent's statement), the Critic disposition, the spec's acceptance-criteria rows and digest, the README start section's path and digest at A, and the follow-up rule id with its commit bound. The card is rendered from the signed request alone.

**The follow-up rule (closed).** H is admitted only when: A is an ancestor of H, A..H is linear with single parents and 1 to 3 commits, H is the recorded delivery tip; the remote tip is absent or an ancestor of A; every change is an add or a modify of a regular non-executable file (mode 100644 on both sides, no deletion, no rename, at most 1 MiB, no private-key block); every path lies in the close-own set of the feature bound at A (the state file; `specs/<F>/lifecycle.json`, `result.md`, `evidence/**`, Critic exports only through the receipt check; the acceptance record only when it names A and the intent; `audit-bundles/<F>/**` whose manifest candidate is A; `backlog/items/*-open-minor-*.md`; the `.gitleaksignore` evidence append of the Critic carry; the calibrated handover); a green final verification names a commit in A..H; and the secret scan of A..H is clean. The spec, PRD, plan, any other document, an external Result, the threat model, the calibration and any source file are refused. Every refusal falls back to today's exact-commit rule: a separate push signature over H.

**When it is offered.** Only when the mode is `signature`, the remote and destination are settled, the repository mode is remote-tracked and the threat model is committed in A. Otherwise the close keeps the two signatures of today (ADR-0106 stage 1, then the push signature).

**What does not change.** `chat` mode (Decision 3 and 4 stand as written; acceptance and push stay two chat clearings). Checkpoint pushes and review-branch pushes never accept (ADR-0106, PO tile 2026-11-20, question 3) and keep their own route. A second push under the same proof is refused (single consumption, delivery tip). Force-push and history rewrite stay forbidden by the guard union.

**ADR-0106 stage 2 answers given by this addendum.** (1) Order: the acceptance stays before the irreversible close. (2) Storage: the signed request and proof live in the close commit, which the follow-up rule admits. (3) Semantics: only the close's own delivery push. (4) One feature per merged signature.

**Elephant defaults for the open design questions (the PO may change each by tile before the ceremony slice is built):** expiry 12 hours from the signature; the calibrated handover counts as a close-own path wherever it lies; signature mode only (no merged chat sentence); one feature per signature; the PO does not answer each open check separately in the terminal (the signed card lists them and the purpose line declares the test); when the push target is not settled at the acceptance stop, two signatures stay; the equality of the plan and spec digests at A with the gate authority after a spec addendum (ADR-0095) is proven in the predicate slice before enforcement is built.

**Limit, stated plainly.** A signature proves that the key holder signed this exact subject; it cannot prove that the PO tested the product (ADR-0106). The card and the hook make the test request unmissable: the signing command, the test list and the purpose line must appear in visible chat text on all three runners before the ceremony may start.
