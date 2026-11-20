# w461 — a Critic whose final message failed the verdict schema is resumed once with a generated repair text (candidate 33, C33-CRR1)

Applies to the applied chain at the stacked base of the candidate 33 build clone. PO direction 2026-11-20: build the Critic repair resume in 33 (po-topics rows T20 (1), T23 (1), T27 (1d)).
Criterion binding: AC-108 is the closest existing accepted criterion (a Critic is resumed only with generated text, never with free text that carries a prior verdict). The PRD and the Spec are unchanged.

## Design (written before the first production edit)

Constraint check (all six hold without a new stored field, a new schema, a new status value, a weaker guard or a Critic-input change):

1. **Closed set of repair codes** (`lib/dispatch-budget-notice.mjs`, `CRITIC_REPAIR_CODES`): `CSM-CHILD-MISSING` (the final message left no Source return: it does not end in the fenced JSON verdict, extra finding keys, `pass` as a string or null) and `CSM-CHILD-INVALID` (a verdict object that does not validate or contradicts itself). These are the two typed codes `critic-split-merge` already prints.
2. **Where the code is carried:** in the grant that already exists. The recorded grant `reason` is exactly one of the two code strings. Nothing else is stored: the repair text is derived deterministically from the grant digest plus that recorded reason.
3. **Text per code** (a fixed template plus the digest, nothing about findings, verdicts, earlier rounds, paths or the Elephant):
   `Grant digest <digest> is recorded as a repair resume (code <CODE>): <per-code head>. When you receive this message, make exactly one read-only tool call first; continue only after the budget hook's DISPATCH-BUDGET-GRANT notice in that call's result names this digest, otherwise do not act and report that no grant was found. Then do no new review work: reply with the same review conclusion as ONE final message that ends in the fenced JSON verdict object of the required verdict schema and nothing after it.`
   The per-code head names only the form defect (`CSM-CHILD-MISSING`: the final message did not end in a fenced JSON verdict object of the required schema; `CSM-CHILD-INVALID`: the verdict object did not validate against the required schema or contradicted itself).
4. **Budget:** `REPAIR_GRANT_EXTRA = 3`. The grant core accepts 1..40; a Critic needs one probe call and the final message, so 3 is the smallest value that leaves slack for the probe. The existing caps stay: the grant is refused past the agent's headroom (`grant-exceeds-headroom`), and a Critic with no headroom still reads `NO-GRANT-HEADROOM` and gets a fresh Critic. A repair code with any other `--extra` is refused (`repair-extra-not-fixed`).
5. **At most one repair resume per Critic, counted without a new field:**
   - the grant script refuses to append a repair-coded entry when the existing (digest-chained) record already holds one (`repair-already-granted`: dispatch a fresh Critic), refuses a repair code for a counter that is not a Critic (`repair-not-critic`), and refuses a reason that starts `CSM-CHILD-` but is not exactly a closed code (`repair-code-unknown`);
   - the guard admits the repair text only while the LAST recorded entry is a repair entry, the record holds exactly one repair entry, and the grant's existing `.announced` marker does not yet hold the repair digest (the marker is written by the hook when the Critic's first counted call after the grant carries the notice, so a repair resume that the Critic has acted on cannot be sent again). Once the repair is spent, a later standard grant restores the standard text; a repair grant admits ONLY the repair text, never the standard resume text.
6. **Guard stays closed:** `criticResumeRefusal` still admits exactly one string for a Critic: the repair text when the last reason is a repair code and the repair is unspent, otherwise the standard text, otherwise nothing. Another agent id, no grant, a repair text built for another digest or code, and every free text stay refused with `DISPATCH-BUDGET-CRITIC-RESUME-NOT-GENERATED`. `criticReadRefusal` is untouched.
7. **The merge reads the corrected final message:** `settleSplitReturns` (`lib/critic-source-return.mjs`, CGR-09) keeps the later Source return of the same recorded child identity for an entry; and a first return that issued no record (the schema failure itself) leaves the corrected return as the only record. Both are measured, see the checks.

## What it adds

- `lib/dispatch-budget-notice.mjs`: the closed set, `REPAIR_GRANT_EXTRA`, `criticRepairCode`, `criticRepairText`, `repairGrantCommandLine`, the repair sentence in the grant notice for a repair reason, and the refusal wording for a spent repair.
- `scripts/dispatch-budget-grant.mjs`: accepts a repair reason with the fixed extra only (typed refusals above); the `continuationMessage` is the repair text for a repair reason and `criticResumeText` (byte-identical to before) otherwise.
- `hooks/guard-dispatch-budget.mjs`: `criticResumeRefusal` derives `expected` as described.
- `scripts/critic-split-merge.mjs`: `CSM-CHILD-MISSING` and `CSM-CHILD-INVALID` (both routes) name the two runnable commands in order (the exact grant command line with the repair reason and `--extra 3`, then send the generated text printed by the grant result with SendMessage) and say when the repair does not apply (an aborted Critic with no final message, or a repair already used: fresh Critic).
- Cases: added to `hooks/guard-dispatch-budget-checkpoint.test.mjs` (registered suite) and the new `scripts/critic-split-merge.test.mjs` (needs registration in the Verify suite list).

## Kernel list entries needed

None. No new lib file is added. `critic-split-merge.mjs` and `dispatch-budget-grant.mjs` now import the existing `lib/dispatch-budget-notice.mjs`, which the guard already imports.

## Final state (orchestrator, candidate 33 chain L)

Built in full in the stacked clone: the grant script (the orchestrating session made that edit, because the budget guard refuses a dispatched agent any edit of it), the hook `criticResumeRefusal` (repair text only while the last reason is a repair code and the repair digest is not yet in the `.announced` marker; a spent repair names a fresh Critic), the merge messages, and the registered suite `critic-split-merge-repair-tests`. Addition beyond the design above: the closed set holds a THIRD code, `CSM-CHILD-OUT-OF-SCOPE` (a child verdict that names paths outside its entry scope; its text adds "limited to the paths of your own entry"; the library message of the splitter stays as the release-and-new-round last resort). GDBC20-22 and the four merge cases are green; grant-notice (16), session-critic-finalizer (132), kernel closure, import closure and hook-runtime snapshot are green. Not proven: the live SendMessage payload shape, and that a Critic follows the "no new review work" instruction. The full Verify run was not made.

## Status at the checkpoint (superseded by the final state above)

Done in the build clone, uncommitted: the three RED cases GDBC20-GDBC22 in `hooks/guard-dispatch-budget-checkpoint.test.mjs` (RED against the unchanged code: 3 of 22 fail, the 19 existing cases pass), the new `scripts/critic-split-merge.test.mjs` (2 of 3 RED, the settle case is the green proof for constraint 7), and the notice library (`lib/dispatch-budget-notice.mjs`: closed set, `REPAIR_GRANT_EXTRA`, `criticRepairCode`, `criticRepairText`, `repairGrantCommandLine`, repair sentence in the grant notice).
STOPPED: the budget guard refuses a dispatched agent every Edit of `plugins/pipeline-core/scripts/dispatch-budget-grant.mjs` (`DISPATCH-BUDGET-GRANT-ORCHESTRATOR-ONLY`, matched by the script name even inside the scratch clone). The briefed item (c) therefore cannot be built by a dispatched Goldfish. Needed: the grant script change of the design (import `REPAIR_GRANT_EXTRA`, `criticRepairCode`, `criticRepairText`, `criticResumeText` from the notice library; typed refusals `repair-extra-not-fixed`, `repair-code-unknown`, `repair-not-critic`, `repair-already-granted`; `continuationMessage` = repair text for a repair reason, `criticResumeText` otherwise) made by the orchestrating session, or a briefing that is not subject to that guard.
Still to build after that: the hook `criticResumeRefusal` change, the merge messages, the check file, the patch.

## Not changed / not proven

- `lib/critic-split.mjs` (the library message of `CSM-CHILD-INVALID` still says "resume that Critic ..."), the Critic briefing template, `roles/critic.md` and `hooks/hooks.json` are untouched; the SendMessage matcher wiring is the existing one.
- A repair grant adds calls to a Critic that returned below its cap; the Critic's existing cap, not the 3 extra, then bounds it. The text forbids new review work; nothing measures that.
- The payload shape of a Claude SendMessage call to the hook stays as assumed by the existing resume case (not proven live).
- The full Verify run was not made.
