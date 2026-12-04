refactor(architecture): C75 the close passes the transcript route into the audit executor and the new chain imports go through public contracts

lib/feature-close-audit-executor.mjs no longer imports scripts/ (forbidden
dependency): close-coordinator passes the transcript audit route as readRunFacts.
The lib entry points that C75 scripts newly import (run-audit-manifest,
the onboarding first form and writability probe, browser-capability-readback,
onboarding-consent-scope, design-review-receipt, usage-ledger-core) are
declared public contracts; the contract-bypass ratchet is lowered by its record
route (pipeline-core-scripts 1173 to 1159, hooks 209 to 199) and the map
overview is regenerated.

AI-Assisted: true
Dispatch: stage-0 (elephant)
