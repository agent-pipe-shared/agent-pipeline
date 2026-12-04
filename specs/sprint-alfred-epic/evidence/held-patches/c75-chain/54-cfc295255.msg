feat(telemetry): C75 AG close telemetry, run and timeline count refusals, calls and net time by one rule

Claude Windows greenfield 070_15 report V5 (PO tile: one counting rule).
lib/usage-counting-rule.mjs (rule c75-ag-v1) counts a tool call once by its
id (compaction copies deduplicated), keeps guardRefusals and scriptStops
apart, and measures net time as active agent time on one merged main and
subagent timeline, excluding human waits and gaps over 10 minutes, with
autonomous stretches split from the following wait. usage-ledger --run,
--timeline, the transcript audit digest and the close telemetry all use it
and print countingRule; the unlabelled refusal sum is gone. Existing
figures restated under QG-04.

Eight new C75-AG cases in usage-ledger.test.mjs.

AI-Assisted: true
Dispatch: stage-0 (elephant)
