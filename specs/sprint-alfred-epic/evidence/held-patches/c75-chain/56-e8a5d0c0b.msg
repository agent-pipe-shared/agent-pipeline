chore(architecture): C75 register the AF pin suite and declare the AG counting rule as a public lib contract

harness/verify-suites.json registers
lib/pins/c75-af-wait-order-adr-decisions-and-status-line-eta.test.mjs.
architecture/map/pipeline-core-lib.md declares lib/usage-counting-rule.mjs
(rule c75-ag-v1), imported by the usage-ledger and transcript-recovery
scripts, as a public contract with its reason line.

AI-Assisted: true
Dispatch: stage-0 (elephant)
