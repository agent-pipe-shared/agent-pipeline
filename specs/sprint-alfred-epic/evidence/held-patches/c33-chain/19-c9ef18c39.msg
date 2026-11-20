feat(slice-queue): a new read-only wave verb returns the parallel wave of independent ready slices, and the fan-out texts name it

`slice-queue.mjs wave` takes the ready slices, runs the existing parallel dispatch planner over them and returns the slices to dispatch now, the ones that wait with their reason and one instruction: dispatch every slice of the wave now, one call each; serializing a member needs `defer` with a reason. The parallel reminder, the slicing nudge and the dispatch references say that fan-out with disjoint write scopes is the default route and name the command. Nothing is written, reserved or started; admission, the registry lock, the host commit, the queue schema and the ledger format are unchanged.

AI-Assisted: true
Dispatch: C33-FAN (goldfish)
