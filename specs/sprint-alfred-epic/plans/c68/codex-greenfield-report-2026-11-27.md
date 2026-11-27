# Codex greenfield analysis of 2026-11-27 (input to C68)

PO-supplied analysis of a Codex greenfield run on WSL (signature mode,
installed C67C), written by that run's own Elephant after close and push.
The report stays in the consumer repository. Its verdict for a bank: fit
for a risk-graded pilot, not for a rollout to all teams.

Strengths it measured:
- A separate Critic found lost keyboard focus, simulated clicks in tests
  named keyboard and touch runs, vanishing temporary scores, hard-coded
  chapter hints, unsolvable custom chapters and collapsing ties. All of it
  was behind a green target check, and the final delta was green.
- Acceptance criteria, candidate, acceptance, close and published head can
  be told apart and bound to their evidence.
- The domain context survived the restart.

Its own time figure ("about 2 h 15") was a partial reconstruction, because
the Codex transcript reader excluded the live session and the child
transcripts. Measured here from the raw rollouts
(`runner-timing-2026-11-27.md`): 150.1 active minutes against a native 18.8
(8x), 54.2 minutes PO wait over 10 PO messages, 22 main and 24 subagent
refusals.

Cross-references: `R` rows are in `claude-greenfield-report-2026-11-27.md`,
`A` rows in `agy-greenfield-report-2026-11-27.md`.

| # | Prio | Finding (report wording, condensed) | Check here | Status |
| --- | --- | --- | --- | --- |
| X1 | P0 | For critical changes, run the Critic technically read-only on an immutable candidate package, and attest execution and model route by machine. When the profile needs that assurance, test the lane before implementation starts. A human acknowledgement must not make missing runner control look fulfilled. | ADR-0123 already probes the route before the design approval; on Codex/WSL the probe is inert without a receipt path (`third-signature-at-close-2026-11-27.md`, cause 1) | confirmed (inert probe); signature tile 2026-11-27 |
| X2 | P0 | One labelled occasion per human decision: name gate, candidate and effect before the terminal command; take the identity from the already verified signer configuration (the actor name was asked again at H6 and H8); import the proof automatically (the PO handed every proof back in the chat); find the same request again idempotently; group product acceptance, risk acknowledgement and push in one flow. Verbatim PO reactions: "das habe ich doch jetzt schon zum 3. mal gemacht?!", "das fühlt sich nicht sehr rund an". | measured: Codex has no signature wait at all, every signature came back as a PO turn; the proof paste happens on all 3 runners (A17); the repeated name question follows EL-36 (`--by` never filled by the agent), so the label must come from the signer configuration, not from the agent | confirmed; signature tile 2026-11-27 |
| X3 | P0 | Storing interfaces: blocked storage, broken data and confirmed deletion must be specified and tested separately. The Pipeline build re-persisted cleared scores: after `localStorage.clear()` a new result wrote 43 and the deleted 42 back. The native build did not. | product defect of the run. Pipeline side: the readiness review asked for none of it on any runner (Claude: export/import missing; Antigravity: no export). Proposal: the design question set and the readiness checklist ask, for persisted user data, about blocked, corrupt and deliberately cleared storage and about export: 3 of 3 runners | confirmed (readiness gap) |
| X4 | P1 | Test the runner-native happy path at the start: bootstrap, child readiness, review packets, stop/handback, git. Print the expected write paths and host commands. A re-call with an already consumed proof answers "done". Seen: `MODEL-ROLE-BOOTSTRAP-GIT-UNAVAILABLE`, `SDC-AUTHORITY-UNAVAILABLE`, a design reader lane that lacked Read/Grep/Glob (false start). | measured: `MODEL-ROLE-BOOTSTRAP-ACKNOWLEDGEMENT-REQUIRED` in design; consumed-proof idempotency not traced | plausible |
| X5 | P1 | Write-parallel slices in separate worktrees with their own index and evidence paths; merge and integrated Verify centrally. Seen: two Goldfish overlapping in one checkout gave `GIT-03-DISPATCH-MISSING` and `AGY-HOST-COMMIT-PATH-MISMATCH`. | same as R2 (Claude 5x mismatch): 2 of 3 runners | confirmed |
| X6 | P1 | One cross-runner exportable event stream (phases, tool results, role runs, semantic RED, token deltas, approval wait, expected refusals); materialize a candidate-bound table from the audit bundle. The run's own reader excluded the live session and all children, so a full census was "not proven". | `scripts/runner-phase-timing.mjs` now reads all three runners' raw transcripts; related R10 (`audit-index collect` empty after the close) and A8 (ledger misses Antigravity waits) | partly addressed (measurement); the in-product stream is open |
| X7 | P2 | Show the effort profile per risk before intake; ADR only for load-bearing decisions; security at the real attack surface; a medium semgrep finding needs an owned triage. Seen: 6 medium HTML-sink findings, exit 0. | A14 the same: 2 of 3 runners | plausible |
| X8 | P2 | The first Goldfish commit was refused for a missing trailer (`GIT-03-DISPATCH-MISSING`). Proposal: pre-checked commit metadata. | measured: `GIT-03` once in design, once on Antigravity | confirmed |
| X9 | P2 | A finished child kept blocking with `GUARD-ORCHESTRATOR-BUSY-POLL`; CDP emulation first failed with "Invalid parameters". | measured: `GUARD-ORCHESTRATOR-BUSY-POLL` 6x in implementation | confirmed |
| X10 | P2 | A further finalize preflight refused a re-check (`SCF-PRELAUNCH-ADMISSION`), and the recorded lineage was used. The repeated administrative finalize was avoidable. | not traced yet | plausible |
| X11 | P2 | The push needed a new remote calibration, a threat-model addendum, a re-bound Verify and security run and a target signature, plus the actor name again: the third terminal act since the push wish. SSH with the given key path was not available, so HTTPS was used. | the push plan is asked in the intake (Antigravity intake had it); proposal: calibrate the remote there and prepare the push artefacts at close, so the push is one act | plausible |
| X12 | P3 | More refusals measured in this run: `GUARD-DEVPLAN-SHELL` 5x and `GUARD-EL01-STAGE0-EXCEEDED` 2x in design (threat model, A10); in subagents `GUARD-READ-COMMAND-UNSUPPORTED` 15x (A19), `GUARD-CROSS-REPO-MUTATION` 4x, `HGO-NARROWER-PUSH-DESTINATION-REQUIRED` 2x; in the main session `DBG-BUDGET-UNENFORCED`, `GUARD-GATE-STRENGTH-SHELL`, `GUARD-ENV-DUMP`. | measured | confirmed (counts) |
| X13 | P3 | While analysing, a git history query with shell escapes was refused as an ambiguous push. | false positive in the push guard; not reproduced yet | plausible |
| X14 | P3 | The Codex approval reviewer (guardian) ran 247 reviews in 12 sessions, about 11 minutes inside the main session's tool calls. | measured | note (host configuration) |
| X15 | P3 | Test first only partly met: the local RED failed in the test harness (`require` in ESM), not on missing behaviour; a RED against a missing skeleton proves no faulty behaviour. | A21: no slice-level semantic RED artefact on Antigravity either | plausible |
| X16 | note | Onboarding spread over several PO turns plus a mandatory restart (H1). | measured: 18.7 gross, 3.8 active; Antigravity needs a restart too (A4) | note |

PO decisions (tiles, 2026-11-27): the scope and the three large items
deferred to C69 are recorded in `agy-greenfield-report-2026-11-27.md`.
X1 and X2 are settled in `third-signature-at-close-2026-11-27.md`: two
signatures at the end, and the Codex/WSL Critic route is reproduced and
fixed so it runs isolated.

Not proven here: the native comparison is a curated export, not raw data;
the two runs differ in mechanics and in how sharp the Spec was.
