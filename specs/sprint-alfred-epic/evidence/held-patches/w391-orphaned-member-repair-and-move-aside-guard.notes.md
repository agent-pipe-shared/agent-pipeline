# w391 - a move-aside that no longer leaves an orphaned continuity member, and the repair for the one it already left (candidate 33, slice C33-T22)

Criterion binding: AC-108 is the closest existing accepted criterion; the PRD and the Spec are unchanged.

Files (clone commits diffed against the stacked base 73568a0b0): `plugins/pipeline-core/scripts/session-authority-repair.mjs` and its same-stem
suite `plugins/pipeline-core/scripts/session-authority-repair.test.mjs`. Both are ordinary files in the clone; the PO applies the patch as the human
operator (the script is on the protected route). No new lib file, no new schema, no new stored status value, no new mirrored copy.

## The stuck state, reproduced (not only read)

Fixture: the existing owner-route project of `scripts/pipeline-state-result-bootstrap.test.mjs` (`ownerRouteProject`, checkpointed Close lifecycle,
`PIPELINE_COR_TEST_ABORT_AFTER_BIND=1` kills the owner after the bind). On the ORIGINAL code, in this order (probe in the clone, not part of the patch):

1. killed owner: State holds a session-cleanup binding (`controller-...`); the registry holds ONE armed onboarding-continuity member, association `bound`.
2. `move-aside --no-goldfish-running`: exit 0, `registryRebuilt: initialized` (the C30I-S6 rebuild). The State binding is STILL held, and the rebuilt registry
   now holds one armed onboarding-continuity member whose association is `{state: unbound, target: null}`. Cause: `initializeSessionAuthorityRegistry`
   reads each producer's baseline; `onboarding-continuity.mjs` `readBaseline` returns a LEGACY operation (`association: unbound`, `phase: armed`) for every held
   binding tuple, and the initializer publishes one member per legacy operation.
3. `heal` (routine-repair, owner-route release): releases the binding (`member: none`, because `releaseLostSessionAuthorityMember` matches only members whose
   association is `bound` to the session), State binding is now null, but the unbound armed member STAYS. `inspect` shows `inFlight: 0` (it counts bound members only) and
   `next: []`: nothing names it.
4. the next owner-route call: `SDC-AUTHORITY-UNAVAILABLE continuity live operation unavailable or ambiguous: observed-operation-differs-in:association; candidates=1 matches=0`
   (this is the consumer's refusal; the typed reason is slice S1, w371). Cause: `continuityObserveCompanionStateWrite` maps EVERY non-released member to a live operation
   (`continuitySharedStatePrivateOperation`); the orphan has none, so the call fails in every fresh session.
5. a second `move-aside` (binding now gone) rebuilds a registry without the member, and the owner-route call completes. So the existing writers can dissolve it, but nothing
   names that and move-aside had already created it.

Finding that contradicts the briefing's wording: the Close lifecycle record (`publication-close/<id>/coordinator.json`, `scripts/publication-close-journal.mjs` and its schema) holds
NO member or binding reference (searched: no `member`, `sessionCleanup` or `armed`). What refers to the member is the State's held session-cleanup binding and, after the rebuild, the
registry's own unbound member. So "retire the stale reference in the lifecycle" has nothing to retire; the lifecycle is untouched.

## Design decision (the briefing's first step)

Design (1), retire the stale reference, in the form the code supports: there is no member to re-register and none to patch in place.
Design (2), re-register the member from the retained aside registry record: NOT built. It needs a writer that publishes a member record carrying an old `memberId`, `bindingSha256` and
`sourceFacts` into a catalogue it was not created by (a new registry writer in `lib/session-authority-registry.mjs`, outside this slice's files, plus the digest/identity questions of
an old record in a new producer baseline): a PO-level decision. Also unnecessary: the member is not needed, the binding that made it is gone.
Chosen: (b) prevent, (a) retire with the writers that already exist (`moveSessionAuthorityRegistryAside` + `initializeSessionAuthorityRegistry`, the pair C30I-S6 already uses), no hand-written record bytes.

## What

`scripts/session-authority-repair.mjs`:

- (b) `move-aside` (and `retire-orphan`) look BEFORE they move. `heldBinding(root)` reads the State with the existing `observeSessionCleanupState`
  (`lib/onboarding-continuity-session-cleanup.mjs`; an orphan binding counts; an unobservable State counts as none, as `releaseDeadContinuityOwnerRouteBinding` does). If a catalogue exists and a
  binding is held: refusal `SAR-BINDING-HELD`, exit 2, NOTHING moved, with `reason` (session id, why, and the other recovery: `session-cleanup.mjs plan-recovery --repo <root>`) and `repair`:
  `routine-repair.mjs run heal --root <root> --reason "<why>"` (releases an owner-route binding whose process is proven gone, member first, binding second, the existing D231 (E) sequence). Without a held binding, or
  without a catalogue, the flow is the previous one, unchanged (SAR22 pins it).
- (a) new verb `retire-orphan --root <root> --no-goldfish-running --reason "<why>"` (same assertion and reason as move-aside, because the whole registry moves aside, retained). `orphanedContinuityMembers(repository)`
  reads the raw onboarding-continuity records (as `producerReport` does) for non-released members of `association.state === "unbound"`. None: `nothing-to-retire`, exit 0, nothing changed (idempotent). Some, and no held binding: the same
  retained move-aside and rebuild as move-aside, result status `moved-aside` plus `retiredOrphans: [{memberId, phase}]` and `registryRebuilt`; the old records stay retained under `session-authority-abandoned` with the registry's own `repair.json`
  marker (the audit record, written by the existing writer). A held binding refuses `SAR-BINDING-HELD` as above.
- `inspect` names `retire-orphan` in `next` ONLY for that state (an unbound non-released continuity member, no held binding); for every other state `next` is byte-identical (SAR24 asserts `[]` before the orphan exists).
- one test seam, `bindingDeps.observe` (the State observation), like `scratchDeps`/`waitDeps`.

CLI result words: `SAR-BINDING-HELD` (a new refusal code) and `nothing-to-retire` (a new exit-0 result word, the sibling of `nothing-to-take-over`) are output words of this CLI, not stored status values and not a schema; `moved-aside` is reused.

## Gates

No gate, signature, push approval or Critic evidence is touched or bypassed. retire-orphan needs the same human assertion as move-aside and moves nothing without a unbound orphan; nothing is deleted (retained aside).

## Tests

`plugins/pipeline-core/scripts/session-authority-repair.test.mjs`: SAR23 (guard: refuses before the move with a held binding, nothing moved or retained, names the heal and plan-recovery; with no binding it still moves) and SAR24 (inspect names retire-orphan only for the orphan state;
a released unbound member is no orphan; held binding refuses; retire-orphan moves aside, rebuilds, retains the old records, reports the member; a second run is `nothing-to-retire`). No existing case changed.
Test-first: both RED against the original code before the first production edit (SAR23 `expected 2, actual 0`; SAR24 `nothing orphaned yet`: `retire-orphan` is an unknown verb), GREEN after (2/2).
SAR24 builds the orphan as a raw member record (as SAR06 does for an in-flight member); the real-fixture proof is the owner-route probe below.

Real-fixture proof with the patch (two temporary probes on `ownerRouteProject`, run in the clone and removed again, so NOT part of the patch; `scripts/pipeline-state-result-bootstrap.test.mjs` is outside this slice's files):

- P1, the consumer's reported start (registry drifted with the armed bound member: killed owner, then the State rewritten as SAR03 does; `inspect` shows `onboarding-continuity` drifted with `inFlight: 1` and names heal and move-aside): `move-aside`
  exits 2 `SAR-BINDING-HELD` and moves nothing -> the named `routine-repair.mjs run heal` releases the owner-route binding and the member (`ownerRoute.status: released`, `member: released`, State binding null) -> `move-aside` then runs (exit 0) -> the next
  owner-route call completes (exit 0). So on a drifted registry the refusal's repair works and the last resort stays reachable.
- P2, a REAL orphan: the old behaviour reproduced through the test seam (`bindingDeps.observe` reporting no binding), then `heal` (binding released, `member: none`): `inspect` names `retire-orphan`, the owner-route call fails with
  `observed-operation-differs-in:association; candidates=1 matches=0`, `retire-orphan` exits 0 (`moved-aside`, `retiredOrphans` names the one armed member, `registryRebuilt: initialized`, `next: []`), the owner-route call completes (exit 0), a second
  `retire-orphan` is `nothing-to-retire`.
- Callers: `lib/routine-repair.mjs` runs heal's owner-route release BEFORE it spawns any move-aside, so heal never meets the new refusal on a releasable binding; when a binding stays held (live or unverifiable owner, not an owner-route binding) its delegated
  move-aside meets `SAR-BINDING-HELD`; `delegated()` in `lib/routine-repair.mjs` (read, not run) returns it as `ok: false` with that code, the reason and the refusal's `repair` as `next`. Routine-repair suite 53/53; that path has no case of its own.

## Coordinator steps and risks

- The suite declares two more case ids (SAR23, SAR24). `harness/config/verify-case-completion-augmentations.v1.json` (row `session-authority-repair-tests`) is a derived file outside this slice; `scripts/refresh-derived-files.mjs` (step `case-completion-augmentations`) extends it.
- Behaviour change: `move-aside` now refuses while a session-cleanup binding is held and a catalogue exists. A binding heal cannot release (live or unverifiable owner, not an owner-route binding) must go through `session-cleanup.mjs plan-recovery` first; the refusal says so. A registry that does not read AND holds a binding: heal's release step reads without the strict reconcile, so it still runs; not proven for every unreadable-registry shape.
- The boundary check is not run here: `session-authority-repair.mjs` grew by about 60 lines.

## Not changed

`lib/*`, `routine-repair`, `continuity-owner-route.mjs`, the close coordinator and its journal (no verb to discard or reopen a lifecycle; none is needed once the orphan is gone), the registry writers, `heal`, `take-over`, `release-lock`, `inspect` output for any state without the orphan, `inspect-aside`.
The consumer's separate wish (a plan that prints the signing command with no live member) is already built (chain E, S2).

## Not proven / open

- The Windows-specific cause (the identity drift and the 64 s) is not addressed; the Linux reproduction shows the dead end through the unbound legacy member, which matches the consumer's refusal (`association` differs) but the consumer's host was not observed.
- The same unbound member also arises when ANY first initialization of the registry happens while a binding is held (D44); only the move-aside route is guarded here, retire-orphan repairs the others once the binding is gone.
- The briefing asks both that `git apply --check` exit 0 on the real repository and allows it to fail on the stacked base: `save-patch.mjs` printed `apply --check on repo: exit 0` at save time; the check file reports a failing apply as skipped.
- Not run live: the `live`, `unverifiable` and `none` outcomes of the release step and `session-cleanup.mjs plan-recovery` named in the refusal text; the refusal text is asserted (SAR23), the paths behind it are existing code.
- SAR24 builds its orphan as a raw member record (the way SAR06 builds an in-flight member), so its registry does not read strictly; the readable registry with a valid unbound member is proven only by probe P2 above, which is not in the patch.
- Import added to `session-authority-repair.mjs`: `../lib/onboarding-continuity-session-cleanup.mjs` (`observeSessionCleanupState`; no first-party import is removed). Kernel closure (`node --test lib/guard-maintenance-window-kernel-closure.test.mjs`, clone): GMWKC01 reports 12 violations, none naming
  `session-authority-repair.mjs`, the new import or any file this patch touches: `native-goldfish-host-state` -> `routine-repair`, `po-human-approval` (2), `push-prepare`, `toolchain-preflight` (2), `routine-repair` spawn edge, `semgrep` (1), and four in critic files
  (`critic-verify-lifecycle`, `critic-packet-preflight`, `session-critic-finalizer`, `critic-generic-batch`). The briefing expected 8; the four critic ones sit in files and imports of the stacked base itself (its last commits move the critic session-result and packet-checkout layers into `lib`; `git log` of the clone), not in this patch, but the base was not re-run without the patch, so "equals the 8 base violations" is NOT shown here. The other ten closure cases pass.
- Suites run in the clone, one at a time with `scratch/agent-out/test-in.mjs`: `scripts/session-authority-repair.test.mjs` 50/50; `lib/session-authority-registry-leftover.test.mjs` 6/6; `lib/session-authority-lock-wait.test.mjs` 5/5; `lib/session-authority-registry-fsync.test.mjs` 12/12;
  `lib/session-authority-registry-fewer-checks.test.mjs` 8/8; `lib/native-goldfish-host-state.test.mjs` 91/91; `lib/routine-repair.test.mjs` 53/53; `scripts/pipeline-state-result-bootstrap.test.mjs` see the report.
- Verify, Critic review and PO acceptance are not run.
