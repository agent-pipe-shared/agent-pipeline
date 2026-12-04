chore(architecture): C75 declare the AK2 and AJ entry points and lower the scripts ratchet

The scripts module's contract bypass grew 1149 -> 1152. AK2 added the
audit store resolver, and AJ made the close read the bundle's kept open items
and the private close journal directory. lib/audit-store-resolve.mjs,
lib/feature-close-audit-executor.mjs and lib/publication-close-journal-core.mjs
become declared public contracts, each with a reason line. The recorded
baseline drops to 1147, and the overview is regenerated.

AI-Assisted: true
Dispatch: stage-0 (elephant)
