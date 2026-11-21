fix(close): the acceptance and SBOM signing steps reach the PO as the copy-safe block, never one raw line (C34-F1)

finish-feature.mjs handed the PO the sign-intent command of the
ONESHOT-ACCEPTANCE-SIGNATURE-REQUIRED stop and of the SBOM override stops
as one raw line; a terminal wrapped it and the command failed. Both stops
now carry poCommand, the shared renderPoTerminalCommand block the design
and push gates already print, and the CLI prints it below the repair.

AI-Assisted: true
Dispatch: stage-0 (elephant)
