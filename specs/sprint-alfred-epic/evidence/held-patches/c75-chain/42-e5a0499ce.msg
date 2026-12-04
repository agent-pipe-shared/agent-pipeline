fix(guard): C75 Y the busy-poll refusal carries its wait as a retry action and a documentation change of a browser product opens the browser check

PO tiles 2026-12-03: GUARD-ORCHESTRATOR-BUSY-POLL ends with one
pipeline.guard-retry-actions.v1 action (the wait-host-commit argv for one live
worker with a declared dispatch id, else wait_agent with timeout_ms 240000);
a feature that changes user documentation (README, docs/ except docs/adr/)
of a browser product names the browser/device check as an open item with
owner at the close (no gate). Held patch c75-y by Goldfish
C75-Y-THE-BUSY-POLL-REFUSAL-CARRIES-ITS-WAIT-AS-A-RETRY-ACTION-AND-A-DOC-CHANGE-OPENS-THE-BROWSER-CHECK.

AI-Assisted: true
Dispatch: stage-0 (elephant)
