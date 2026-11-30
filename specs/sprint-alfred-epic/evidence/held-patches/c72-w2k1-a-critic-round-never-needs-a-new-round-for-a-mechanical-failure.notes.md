# c72-w2k1 — a Critic round never needs a new round for a mechanical failure (W2-K1, D-S2)

Criterion binding: AC-264 is the closest existing accepted criterion; the PRD and the Spec are unchanged. This patch is a DELTA on top of the C72 wave-1 chain plus W2-R0 (its base is the chain with W2-R0 committed), so it does
NOT apply to a checkout before those are applied. Required order: the wave-1 chain, then W2-R0, then this patch. `git apply --check` was run against the integrated clone of that chain (exit 0); against the real checkout it is expected to fail until
the chain is in. The check test therefore does not run `git apply`.

## What it adds

- **Stop check** `hooks/critic-verdict-stop-check.mjs` (its own `SubagentStop` group in `hooks/hooks.json`, listed in the runtime inventory of `hook-governance-scope.test.mjs`; Claude only). A Critic that stops while exactly one claimed packet of its
  runner awaits a verdict, and returns no verdict that satisfies the schema (or one that contradicts its own pass), is sent back ONCE with the GENERATED text `criticVerdictStopText` (`lib/dispatch-budget-notice.mjs`, built from the same heads
  and the same final-message instruction as the grant route's `criticRepairText`, so the two routes cannot ask for different things). The second stop, `stop_hook_active`, two open packets, no open packet, another agent type and every fault allow
  with empty stdout. A valid verdict (final message, else the child's own hand-back) is kept privately in the packet directory (`critic-return-capture-<digest>.json`: mode 0600, exclusive, closed key set, text digest). The Source return record
  is still issued by `native-goldfish-host.mjs`, so nothing is sealed twice; a file at `verdictPath` is never sealed from.
- **Recovery mode of `critic-round close`** (no new script, no new artifact kind), entered by the close itself: when the collect step refuses CRR-NO-RECORD, CSM-PACKET-NO-RECORDS or CSM-CHILD-MISSING, the close replays the captured final
  message of the Critic's own stop through the existing Source-return issuer at the time of the original stop (`salvageCapturedReturn`), collects again and finalizes. The record is source-issued, never caller-authored (the receipt of the
  walked chain says `source-issued-origin`). The result carries `recovery: { used, reason, input, replayed }`. The only input is that private capture: a file at `verdictPath`, a saved message, and a capture with a wrong digest, packet, runner,
  key set or mode are never read. With no usable capture the refusal says so and names a new dispatch as the last resort.
- **Refusal texts**: CSM-PACKET-NO-RECORDS and CRR-NO-RECORD (non-Codex) print the recovery in order (the identical close again, the generated resume via the repair grant with the exact text shape, a new dispatch last) and no longer name
  `--message-file` on Claude; the Claude refusal of `--message-file` itself names the working route. Codex keeps its message-file text.
- **B21 at admit**: `admit` on an existing packet answers already-admitted only for the same route (all six route fields). Another route re-binds a packet that shows no launch trace (the packet is released with an audit line, then admitted afresh under the same
  packet id); a packet with a launch trace refuses SCF-PRELAUNCH-BINDING naming the field, both values and the repair. Both the feature path and the held generic-batch path are covered.
- **B21 at finalize**: SCF-PRELAUNCH-BINDING for a route names the field, both values and the repair (it said only "invalid"). The close re-binds the request to the sealed admitted route ONCE for a runner-issued verdict (never a caller-authored one) and the result
  lists each field with both values (`recovery.reboundRoute`).
- **B24**: a round that is finalized but whose lineage is not registered is a typed retry over the SAME output: the close registers the lineage in process; its refusal prints the cause and says "typed retry, never a new dispatch". The FPR-LINEAGE-COMPILE texts name that route before the takeover supersede
  (which stays for the case that correction commits already follow).
- **B9**: CCA-EVIDENCE-DIGEST gets a typed four-step recovery (it ended in "no sanctioned self-service recovery"); CCA-MANIFEST-READ already carried its typed command and is pinned byte for byte, so it is unchanged.
- **B22**: CLOSE-CRITIC-EVIDENCE-MISSING names the consumed receipts (packet, reviewed candidate, receipt digest) an addendum binds to.
- **CGB-CONFLICT, typed release**: `closeCriticRound` takes `options.release` and releases the round's own stuck packet only when it holds no Critic output (an output is recovered, never discarded); the packet is parked, never deleted.

## Checks

RED first: three new cases of `lib/critic-round.test.mjs` failed on missing behaviour before any production edit. Then GREEN: `critic-round.test.mjs` 11/11, the new hook test 5/5, `hook-governance-scope.test.mjs` 9/9, the new pin 4/4,
`critic-split-merge.test.mjs` 16/16, `session-critic-finalizer.test.mjs` 157/157 plus the five C72-K1 chain cases (real admit, real stop check, real issuer, real close, real finalizer, consumed receipt read back).

## Not changed / not proven

- The Critic cannot write its verdict to `verdictPath` itself: the budget guard (`lib/guard-dispatch-budget-part-1.mjs`, DISPATCH-BUDGET-CRITIC-WRITE-CONFINED) confines Critic writes to its notes file and is outside this scope. The stop check works on the final message and the hand-back, which is what the runner records.
- The explicit `--recover` and `--release` flags are not added: `prepare-dispatch.mjs` (read only here) parses the `critic-round close` flags at its flag table (line 557) and in the loop (line 696). The recovery mode needs no flag; `options.release` is wired and tested in `closeCriticRound` but unreachable from the command line until that flag exists, so no refusal names it yet.
- Antigravity has no capture (its record is issued by `hooks/antigravity-pretool-guard.mjs`, outside the scope); its recovery input is the existing Source return record. Codex has no capture either (the stop check is registered for Claude only; `hooks/codex-hooks.json` is outside the scope).
- B22 derivation for the dispatches of a split round finalized under one packet and one task id is NOT extended: the binding rule lives in `lib/review-admission-read.mjs` (outside the scope); only the refusal now names the receipt digest, and that note is pinned by source text, not exercised by a close run.
- `agents/critic.md` and `agents/critic-high-risk.md` are unchanged (the final-message instruction already requires the verdict block; the agent files carry a preimage re-pin).
- The effective model of a Critic is not observable at SubagentStop, so a re-bound route records the admitted values and the receipt of the close names both.
- The full Verify run was not made. New suites (the hook test, the pin) need registration in `harness/verify-suites.json` and the capability inventory.
