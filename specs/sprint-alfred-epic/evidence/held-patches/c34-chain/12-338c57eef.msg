feat(hooks,dispatch): enforce EL-01 Stage-0 bounds across all runners and cache dispatch liveness queue lookups (C34-EL01)

- Enforce ADR-0101 Stage-0 <=3 non-exempt files and <=60 changed lines (including nested scratch git checkouts) in guard-el01-tripwire across Claude, Codex (Edit/Write/apply_patch), and Antigravity.
- Wire in-process guard-slicing nudges and dedicated guard-dispatch budget into antigravity-pretool-guard, treat Workspace 'branch' as isolatedCall, and cache resolveGovernedItemQueue per root in dispatch-record-liveness (30.5s -> <0.5s).

AI-Assisted: true
Dispatch: stage-0 (elephant)
