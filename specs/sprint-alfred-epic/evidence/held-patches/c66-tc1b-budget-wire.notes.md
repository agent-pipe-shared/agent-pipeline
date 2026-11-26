# C66 TC1B — the package estimate reaches the binding; grant ceiling 1..80

Coordinator follow-up to `c66-tc1-budget-grammar-timeout` (PO tile T16, small-item exception), built in clone `scratch/agent-out/c66-tc1` as commit 95b88b8a5 on top of the TC1 delivery f60d87e13.

## What

- `scripts/dispatch-briefing.mjs` `packageBindingOptions` passes an integer `estimatedToolCalls` from the package into the binding, so the start budget follows the briefed estimate (TC1 built the core half; this is the dispatcher-side wire).
- `scripts/dispatch-budget-grant.mjs`: header and usage name the per-grant range `<1..80>` (PO tile T16: 40 -> 80).
- `hooks/guard-dispatch-budget-checkpoint.test.mjs` restated (QG-04): GDBC07 boundary 41 -> 81, the help regex `<1..80>`, GDBC15 large headroom prints `--extra 80` and "it grants 80 calls".

## Evidence (clone, one suite at a time)

- guard-dispatch-budget-checkpoint 23/23 exit 0 (22/23 before the GDBC15 restatement).
- dispatch-briefing 230/230 exit 0.
- dispatch-budget-core 12/12 exit 0.

## Apply order

After `c66-tc1-budget-grammar-timeout.patch` (base f60d87e13). `c66-tl-dead-lock-self-heal.patch` is built on top of this one (TL base 95b88b8a5).
`apply --check` was run only against clones that already contain the change and therefore failed as expected; the clean apply is proven by the chain rehearsal, not yet run.

## Not proven

No Full Verify; no live dispatch with an estimate above the tier default.
