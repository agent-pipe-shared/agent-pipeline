test(architecture): a registered case freezes the inverted layering of the plugin lib so that it can only shrink

The case reads the live tree: no file directly in plugins/pipeline-core/lib may import scripts/ or hooks/ unless it is on a literal list of the 56 files that do today, and a listed file that stopped importing must leave the list. A new offender fails with the instruction to move the shared code into lib/. The case lives in the already registered architecture-boundary-check suite and is deleted when the declared module graph enforces the layer order. It lists the owner-route part file of session-requester-bridge, so it applies after the full split of that module.

AI-Assisted: true
Dispatch: stage-0 (elephant)
