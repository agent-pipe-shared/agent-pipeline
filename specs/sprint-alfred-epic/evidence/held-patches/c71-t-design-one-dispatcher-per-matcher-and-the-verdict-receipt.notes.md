# c71-t — design: one dispatcher process per PreToolUse matcher and a bounded verdict receipt (ADR-0127 Decisions 2 and 3)

Delta `8f3724563750891bb252429ef41d0bd01422f6a9..HEAD` of the slice clone. It applies only on top of candidate 70, the first C71 slices and ADRs, and every C71 slice through C71-S (in that order); it does not apply to the bare repository HEAD. Binding: AC-264 is the closest existing accepted criterion; the PRD and the Spec are unchanged. Design slice: no production code, no test edit, no hook, no `hooks.json`.

## What it adds

One new document, `specs/sprint-alfred-epic/plans/c71/designs/design-adr-0127-d2-d3-dispatcher-and-verdict-receipt.md`, answering the seven questions of the briefing:

1. Wiring: the per-tool guard table derived from today's `hooks.json`, the new PreToolUse shape (13 entries to 7: five dispatcher families plus the unchanged advisor and SubagentHandback entries), the single source of truth `hooks/pretool-guard-table.mjs`, and how Codex and Antigravity keep working (guards keep their direct-invocation tails; no adapter edit).
2. The guard contract (`evaluatePreToolUse(input, ctx)`), a per-guard table of what each of the 14 guards needs, and the per-call read cache with what is cached and what never is.
3. Union parity: the dispatcher algorithm, the case table (malformed input, throw, import failure, budget counting, stand-down, warnings plus refusal, timeouts) and the parity test against separate processes on a fixed matrix with twin side-effect state.
4. Pin inventory measured on the clone: 56 test files mention `hooks.json`, 8 parse the Claude PreToolUse array, 2 enumerate hook names; per suite green, restated (with the restated assertion, each at least as strong) or obsolete.
5. The verdict receipt: location, format, bound identity per fact, how file id and ctime are read, the 4-hour bound, invalidation, fail-closed fallbacks, kernel closure, which consumer uses it for which fact.
6. Six slices (S1 to S6) with exact write scope, targeted suites, RED case, estimate and order; the Edit/Write/NotebookEdit family is wired first (S3 after S1 and S2).
7. Risks and what stays unmeasured until a Windows run.

## Findings the PO should see

- Nine of the 14 guards are top-level scripts with `process.exit`; only five already expose an evaluator. The dispatcher therefore needs a mechanical extraction first (S2, S4, S5), proved by evaluate-versus-spawn equality tests.
- PO decisions needed (in the document, section 0): D1 chain semantics (ADR text says the first refusal ends the chain; the host runs every hook and refusal-path writes of later guards would be dropped; recommendation: run all, aggregate), D2 how the receipt file is trusted without a native probe (recommendation: MAC with a per-user key; ADR-0127 addendum and register entry before receipt code), D3 warnings on a refusing call.
- Observations kept bit for bit and reported, not fixed: PowerShell has no budget or worktree guard; Agent has no budget guard; a crashing guard exits 1 (an allow with a warning) today.

## RED / GREEN

The check test (patch exists, adds only the design document) was RED before the patch existed (exit 1, `evidence/C71-T-DESIGN-ONE-DISPATCHER-PER-MATCHER-AND-THE-VERDICT-RECEIPT-red-evidence.txt`) and GREEN after `save-patch` (`apply --check on scratch/agent-out/c71-int: exit 0`). Note: the exit 1 against the real repository HEAD is expected.

## Not changed / not proven

- Nothing was measured on Windows. Unmeasured and named in the document: concurrency of the host's hooks, host default and timeout behaviour, stdout merge of two hooks, whether Node `ctimeNs` equals the NTFS ChangeTime of the ADR bench (including inherited-ACE propagation), directory ctime churn and the receipt hit rate.
- No guard, hook, `hooks.json`, test, kernel list or inventory was edited; every such change is a slice of the plan.
- The count of pin suites is a scan of the clone, not a Verify run; S3 re-derives it before editing.
- The full Verify run was not made; this slice has no product code.
