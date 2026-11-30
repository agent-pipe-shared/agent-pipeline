# ADR-0096: A gate-definition change needs a bound proof, at commit and at close

> Agent-Pipeline · Sprint Alfred · 2026-11-13

**Status:** accepted (2026-11-13, PO tiles, register D248). Built in candidate 29c. Not yet run on a real consumer repository.

**Context source (PO tiles, 2026-11-13, Claude test run 3 finding L4):** the PO chose:

- "Only first creation free (recommended)" for `architecture/boundary-policy.json`;
- "Counts, labelled (recommended)" for `configure-verify` as proof;
- "Refuse everywhere" for features already in flight at install (against the report-only recommendation);
- "At commit and at close (recommended)" for where the rule is enforced.

## Context

In the third Claude test run the Elephant changed gate-definition files in stage-0 commits. One of them had no proof at all. The Critic and the PO could not see that a gate had been weakened. A gate-definition file decides how strong a gate is: the verify command, the calibration, the boundary policy, the fitness model, the manifest gates, the guard configuration, the push-approval mode, the trust anchors.

The commit-time backstop already exists for every entry of `GATE_STRENGTH_PATHS` (the pre-commit hook). It refuses a staged protected path unless one closed union admits it:

- a signed quality package;
- the closed-continuity binding;
- a writer-commit capability armed by a sanctioned writer;
- the configure-verify transition;
- a maintenance window;
- a consumed human-guard-override capability;
- the first appearance of the path in history;
- the trust-anchor bootstrap upgrade.

That backstop has three gaps:

1. **Two files are missing from the table.** `architecture/boundary-policy.json` and `architecture/fitness-model.json` are not in `GATE_STRENGTH_PATHS`, so an agent edits them freely.
2. **The close never asks.** It does not check whether a gate-definition change in the feature range carried a proof.
3. **Commit-time evidence stays on the device.** A record the hook leaves is private to that machine. A commit that bypassed the hook leaves none: `--no-verify`, a hook not yet installed, or the PO's own held-patch apply script, which commits with `--no-verify`.

## Decision

1. **Two more gate-strength paths.** `GATE_STRENGTH_PATHS` gains:
   - `GS-16 architecture/boundary-policy.json`;
   - `GS-17 architecture/fitness-model.json`.

   The Write/Edit guard, the shell lane and the pre-commit hook all follow the table, so the commit side needs no new code path.
   - The first creation stays free by the existing first-appearance rule. "First appearance" means that no ancestor commit names the path, deletions included. Deleting the file and creating it again is therefore not a first appearance, and staging the deletion itself needs proof.
   - The sole writer of the fitness model, `pipeline-state.mjs materialize-architecture`, arms a writer-commit capability for exactly the bytes it wrote. A closed writer-to-path map admits `GS-17` for that writer and no other gate-strength path. The PO-approved design is its authority.
2. **The gate-definition set.** The close checks a subset of the gate-strength table, called the gate-definition set:
   - `GS-1` `pipeline.user.yaml`;
   - `GS-2` the trust anchors;
   - `GS-3`/`GS-5` the manifest;
   - `GS-4`/`GS-7` the guard configuration;
   - `GS-10`/`GS-11`/`GS-12` the calibration;
   - `GS-13`/`GS-14` the policy lock;
   - `GS-16`, `GS-17`.

   Plugin source (`GS-8`/`GS-9`) and onboarding staging (`GS-15`) have their own routes and are not part of it.
3. **The close walks every gate-definition change of the feature range.** It walks the first-parent history of the range, not only stage-0 commits, each commit against its first parent, so a merge counts with what it brings in. The range is the feature's own (from the first commit of its `specs/<feature-id>/` folder); a consumer whose approved Spec lives in a dated folder (`specs/<date>-<slug>/`) gets the range from the first commit of that folder. A change of `pipeline.user.yaml` that touches only fields the write guard exempts is no gate change. For each change (commit, path, blob) it derives a proof, durable evidence first:
   - **first appearance:** no first-parent ancestor of the commit names the path;
   - **trust-anchor bootstrap:** for `GS-2`, the exact no-anchor to one-anchor upgrade the pre-commit hook admits;
   - **materialization:** for `GS-17`, the committed `architecture/design-materialization.json` in that commit's tree names the path with the blob's sha256;
   - **configure-verify:** for `GS-10`/`GS-11`, the private configure-verify transition record of that commit. It is labelled "confirmed via runner prompt, not signed", as the PO chose;
   - **human-guard override:** a consumed capability for the path, re-verified against its MAC and its candidate binding, never trusted by a kind string;
   - **acknowledgement:** the PO's signed acknowledgement of the range (Decision 4).

   A change with none of these is unproven. The close refuses while any change is unproven (`CLOSE-GATE-CHANGE-UNPROVEN`), with no cut-off for features already in flight at install.
4. **The repair is one signed acknowledgement per feature range.** History cannot be rewritten, and a revert leaves the old commit in the walk. The only exit is the PO's acknowledgement, after the fact, of exactly the unproven list.
   - It is a critical-action kind (`acknowledge-gate-definition-changes`) in the `gates.human_approval` mode, fail-closed to `signature`, through the same ceremony as the acknowledgement of a caller-authored Critic.
   - The agent runs `pipeline-state.mjs approve-gate-change-acknowledgement --by <label>`. `--by` is only a label the PO gave for this command (EL-36).
   - The subject binds the feature, the candidate commit and the sorted list of (commit, path, change, blob sha256).
   - A later unproven change is not covered and needs a new acknowledgement.
   - The record is labelled "acknowledged after the fact".

   This route also covers device-local records that are missing on the other machine and commits that bypassed the hook.
5. **Seen early, not only at the close.** A read-only `close-coordinator.mjs gate-changes --root <root>` lists the unproven changes with the exact repair command; the one-shot close (`finish-feature.mjs`) asks it before Verify and stops there, so nothing is written and no Verify is spent before the acknowledgement.
6. **The Critic and the bundle see every gate change.** The audit bundle carries the derived list (evidence item `gate-changes`): each change with its proof kind and reference, and its label where it is not a signature; the item is coded `GATE-CHANGE-LABELLED` when any proof carries a label. The acknowledgement's public proof object travels like the other critical proofs. The Critic sees every change in the diff of its range, which it constructs itself; the proof list is not handed to it, because a list handed to the Critic would be a hunt list its contract forbids (ADR-0014).

## Consequences

A gate weakening can no longer pass silently. The commit side refuses it unless something admits it, and the close lists it with its proof or refuses it.

The price:

- A feature in flight at install, including one of this repository, may need one PO acknowledgement before it can close.
- Commits applied with the PO's held-patch script carry no commit-time record. They need that acknowledgement when they touch a gate-definition file.

Known limits:

- The configure-verify transition and the human-guard-override capability are private to the device that recorded them. A close on the other machine does not find them and falls back to the acknowledgement.
- A merge is walked as one change against its first parent: the commits of the merged branch are not walked one by one, and a file the branch created and then changed counts as a first appearance at the merge.
- The acknowledgement record is kept in the private approval store of the device that recorded it, like the other critical approvals; its public proof object travels in the audit bundle.
- The acknowledgement proves that the PO saw the list, not that each change is sound. The Critic still reviews the content.
- Under `chat` the acknowledgement is an attributed record, not a proof, as for the other critical kinds in that mode.
- Not run on native Windows.

## Affected contracts

- ADR-0059 (signed human-guard override: a consumed capability counts as proof);
- ADR-0061 / ADR-0074 (the critical ceremony and its new kind);
- ADR-0085 (the fitness model is materialized from the approved design);
- ADR-0014 (the Critic input carries the gate changes);
- ADR-0091 / ADR-0090 (the close and its audit bundle).

## Amendment 2026-11-14: a signed verify-command replacement is its own proof kind (ADR-0100, D252)

Decision 3 gains one proof kind for `GS-10`/`GS-11`: a configure-verify transition record of this device that carries a `replacement` member counts only when the approval of kind `replace-verify-command` with that subject digest is in this device's store, and then as `verify-replacement` -- no label when signed, "chat-attributed, not signed" otherwise. Such a record never falls back to the first-configuration kind `configure-verify`. Device-local as before; on another machine the change needs the acknowledgement of Decision 4.

## Addendum 2026-11-30: a dependency the signed design declares is planned, an unplanned later exception keeps the signed override (C72 W2-P, B7)

PO decision of 2026-11-29: the dependency graph is judged where it is designed, not first at Verify. A module dependency the signed design declares (the design block's `allowedDependencies`) enters `architecture/boundary-policy.json` as an exception at plan approval, with the design as its reason; the design signature covers it, so it needs no override of its own. A dependency the design does NOT declare and the code later needs is an unplanned exception: it keeps the signed override of Decision 3 (`architecture/boundary-policy.json` is a gate definition). The dependency graph is checked while it is designed, in the design review and at `architecture-boundary-check.mjs --write-policy`; the read-only check of a proposed graph before the PO signs is `architecture-boundary-check.mjs --preview-prd <prd>`.

Status: the decision above is recorded; the `--write-policy` wording (the reason of every proposed `forbidden-dependency` exception names the design route and the signed override) is delivered. The design-time ENTRY into the policy file is not built, and the open question is its keying: a policy exception is keyed by the importing file (`rule`, `path`, `target`), while a design declares dependencies per module, so the entry needs either a module-level matching rule in the gate definition or the file list of a materialized tree. Until that is settled the map's `allowedDependencies`, derived from the same signed design, is what the check reads.
Module-pair rule (C72 W3-P2, supersedes the keying question above): the keying is by MODULE. At plan approval every dependency the approved design declares between two modules is written into `architecture/boundary-policy.json` as a `modulePairs` entry `{from, to, origin: "design-approval", designDigest}` in the same bound State transaction (a declared companion effect, sealed, rolled back with the State write); the boundary check admits a file import whose importing file and imported file are owned by exactly those two modules. An entry counts only while its `designDigest` is the digest of the ACTIVE approved design (the approval still binds the PRD bytes on disk) and that design still declares the pair; a stale entry, a hand-added pair or an unreadable State admit nothing, and the file-keyed exceptions keep working unchanged. No policy is created ahead of the first greenfield materialization (the map it writes carries the design's dependencies). A rewritten EXISTING policy is a GS-16 change; the proof kind that admits it is the one named in the next paragraph.

Design-approval proof kind (C72 W4-P3): `gate-definition-changes.mjs` gains a sixth non-override proof, `design-approval`, for `GS-16` only. A change of an existing `architecture/boundary-policy.json` is proven when, against its first parent, every member of the policy other than `modulePairs` is unchanged and the resulting `modulePairs` are exactly the entries `approve-plan` derives from the CURRENT approved design (the earlier entries not written by a design approval, then one `{from, to, origin: "design-approval", designDigest}` per pair the design declares), the digest being that of the design whose approval is still current for the PRD and Spec bytes on disk. The proof carries that digest as its reference and no label. A hand-added pair, a removed rule or exception, any other edit in the same commit, a stale digest, a digest of a revoked approval, an unreadable State or a reader fault is not admitted and keeps the human-guard override of Decision 3; a deletion or a re-creation is not a change this proof covers. Scope of the proof: it is derived by the close walk (Decision 3) and shown by `close-coordinator.mjs gate-changes`. The pre-commit hook admits a staged protected path through its own closed union (writer capability map `WRITER_GATE_STRENGTH_IDS`, `lib/protected-test-paths-core.mjs`), which does not name `approve-plan` for `GS-16`; the commit side of this rewrite therefore still passes through its existing routes until that map is extended.
Addendum 2026-11-30 (C72 W6-FL; the decision text above stays as recorded; the last sentence of the paragraph before this one describes the state before W5-A): the writer capability map now names `approve-plan` for `GS-16` (`lib/protected-test-paths-core.mjs`, C72 W5-A). The pre-commit hook therefore admits the commit of an `approve-plan` rewrite of an EXISTING `architecture/boundary-policy.json` by the same design-approval proof as the close walk: the staged bytes must be exactly HEAD's policy rewritten as the CURRENT approved design derives it (`designApprovalPolicyDigest`, shared by both routes, so they cannot disagree about a rewrite). Everything else is unchanged: a stale or absent approval, a hand-added or missing pair, an edited bound or rule, a policy never tracked at HEAD, an unreadable State, any other writer and any other gate-strength path (`GS-17` stays the materialization's alone; `close-feature` arms none) still need the human-guard override of Decision 3.
Related and open (outside this slice's files): declaring `architecture/boundary-policy.json` in the Spec scope by declaration, so a Critic does not fail the file the Pipeline itself requires as out of scope.
