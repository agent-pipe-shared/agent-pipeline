# Candidate 33: topics for the PO (collected while the PO was away, 2026-11-20)

Rule while the PO is away: no questions; a recommended option is built where it is additive, read-compatible and never blocks a repository that is green today; everything else is a tile here. Critic and Full Verify are suspended and not run. Neutral wording, no private names, no machine paths.

State words: BUILT = in the candidate 33 chain (implementation complete in a build clone, not applied); TILE = waits for the PO; DRAFT = a document only; NOT RUN = suspended or not possible yet.

## Topics

| # | Topic | State | Recommendation | Needs the PO |
|---|---|---|---|---|
| T1 | File and module bounds: the verification C33-AF0 is delivered (`../architecture-bounds-verification-2026-11-19.md`); its eight decisions are listed below as T1.1 to T1.8 | decisions open, additive report-only changes BUILT (see the plan) | the recommendation of each decision below | decide T1.1 to T1.8 |
| T2 | Meaning of "all open points": the handover of candidate 32 (section 2), the signing-command finding of 2026-11-20, the findings of a consumer session of the same day and the greenfield report of candidate 32. The roughly 400 open backlog items are NOT in candidate 33 | decided by the Elephant | keep | confirm or widen |
| T3 | Remediation of the Pipeline's own source (package `af1.package.json`) | parked; needs its own model exception; the label given for C33-AF0 covered that one dispatch only | re-cut it against the decided bounds, module cut and dependency direction first | give the model exception and a label, after T1 |
| T4 | Acceptance by signature | ADR-0106 DRAFT, nothing built | stage 1 (local, signature mode) after the ADR is released | release ADR-0106; answer: may a push to a review branch stay without acceptance, or does acceptance belong at merge or release |
| T5 | Signing command visibility: the command reached the PO only after the blocking wait (backlog item of 2026-11-20) | BUILT: the message ends after the sentence and the wait runs as a background call whose exit wakes the next turn; a runner without that wake keeps the in-turn wait | keep; the alternative "the tool prints the command first" needs a tool that streams output, a consumer session prefers it but its evidence is indirect | confirm or choose the alternative |
| T6 | Parallel by default | BUILT: the reminder and the three slicing nudges say that serial work on independent packages needs a one-line stated reason; ADR-0102 amended | keep. Open for the PO: MP-11 says default 3 to 5 agents with a justification and a calibration run while `docs/operating-model.md` (authoritative on conflict) says there is no fixed ceiling; the opt-in wording of tooling-policy T6; the one-writer-per-message wording; worktree isolation by default (needs the briefing generator to prepare the worktree route, and the measurement of the Claude worktree probe, PO decision of 2026-11-18); the hard stop after a single-entry worktree list | align MP-11 and T6 with the operating model; decide the rest after the probe |
| T7 | Reader review of the user documentation | NOT RUN (it binds to committed documents of the real repository) | run it after the PO applied the chain, on the rewritten `docs/usage.md` and `README.md` | go to run it |
| T8 | 0.7.1 items: Codex model and effort at dispatch, splitting a very large initial requirement into epics | out of candidate 33 | keep in 0.7.1 | confirm |
| T9 | Full Verify and Critic of candidate 33 | NOT RUN (suspended) | Full Verify of the installed candidate on the PO's word | word |
| T10 | PO topic list of the first machine (it was kept outside git) | not available on this machine | send it or copy it into the repository | provide |
| T11 | Greenfield report of candidate 32 (Claude, running in parallel) | pending | its findings flow into candidate 33 before the stamp | deliver the report |
| T12 | Findings of a consumer session (2026-11-20): (1) a worktree-isolated clone starts at `origin/HEAD`, not HEAD, and has no `node_modules`, so tsc, vitest and eslint cannot run there; (2) the guard refuses `rg -g "*name*"` and a negated `--glob`; (3) `modelRoleBootstrap` stays `unavailable` without a model route in `pipeline.user.yaml`; (4) the stale-hook notice is visible only in the preflight; (5) `wait-host-commit` is capped at 170 s (it is meant for the 20 to 45 seconds after a hand-back, not for the run itself) | to triage | (1) goes with T6; (2) and (4) 0.7.1; (3) a model route is the PO's (ADR-0089); (5) no change | triage |
| T13 | `slice-queue defer` stores its reason only as a hash, so a serial choice leaves no readable reason | not built | a readable bounded reason in the ledger is a design change (the ledger is exported) | decide |
| T14 | What AF0 saw in passing and did not touch: `scripts/arch-measure-summary.mjs` prints `undefined` for the files and lines of every module; `scripts/arch-measure-size.mjs` counts one line more per file than the check; `architecture/fitness-model.json` lists 4 modules, the map 5; 54 of the 103 line exceptions in `architecture/boundary-policy.json` are stale (test files) and 34 of the other 49 are past their accepted size | not built | part of the remediation list (T3) | with T3 |

## T1: the eight decisions of the bounds verification (section G.1 of the document)

| # | Decision | Recommendation of the document | Built in candidate 33 |
|---|---|---|---|
| T1.1 | What the blocking file rule means: keep 1000 lines, or one read page (64 KiB or 2,000 lines, report first, enforced later), or no blocking at file level | (b) in two steps: now report bytes and keep `lineBound` 1000; after one release of data decide the enforced byte ceiling | the reports only; the enforced rule is unchanged |
| T1.2 | Retire the default numbers 500 and 2,500 from the readback | yes (never measured, another population than the check, the module number contradicts the cap of 64 modules) | yes, as its own commit of the chain; drop that commit to say no |
| T1.3 | Module size: no absolute budget; report size and share, flag the outlier | yes | yes (module report) |
| T1.4 | The module cap of 64 | keep; decide a second level only when a real project needs more | nothing |
| T1.5 | Dependencies for other languages and package-name imports | yes, report first, from an edge list the project's own tool writes | yes (optional file, report only) |
| T1.6 | Ratchets: 34 of 49 accepted sizes were outgrown within a month | keep the rule strict; every outgrown ratchet is an entry of the remediation list | nothing |
| T1.7 | Order of the Pipeline's own remediation | module cut and dependency direction first, files over one read page second | nothing (T3) |
| T1.8 | Existing large systems | do not present the product as verified for an existing system of CRM size until the adoption route was exercised on one; name it as open in the release notes | the sentence in the what's-new page |
