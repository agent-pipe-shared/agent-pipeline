# C68 build plan: ten bundled dispatches plus Elephant stage-0 work

PO direction (2026-11-27): a dispatch carries a lot of fixed overhead, so the
remaining C68 scope goes into **about ten large dispatches**, bundled by code
area. Small items are fixed directly by the Elephant (stage-0: at most 3
files and 60 lines per commit), and so are the ADRs and plan documents.
Already landed: S7 (`a08fd2aef`) and S1 (`f7614316c`).

Row ids:
- `R`: `claude-greenfield-report-2026-11-27.md`
- `A`: `agy-greenfield-report-2026-11-27.md`
- `X`: `codex-greenfield-report-2026-11-27.md`
- `F1` to `F7`: `agy-windows-consumer-findings-2026-11-27.md`
- `SIG`: `third-signature-at-close-2026-11-27.md`
- `VEP`: `consumer-verify-drift-2026-11-27.md`

## Dispatches

| # | Bundle | Items | Wave |
| --- | --- | --- | --- |
| D1 | Close, signatures, PO acts | SIG (no separate Critic acknowledgement; the acceptance request names the Critic disposition in purpose and binding; ADR-0123 fold retired, the route probe stays a status warning); A7 (bind the Antigravity Critic child by the host-observed id, refuse a mistyped id with a repair); R4 (read-only render verb for the signing command, no `approve`, no `--by`); R14 (the driver starts proof-wait itself after printing, including the push); A17 (after signing: "nothing to paste back"); X2 (the actor label from the verified signer configuration, never asked again; one grouped flow for acceptance and push); X4 part (a re-call with a consumed proof answers done) | 1 |
| D2 | Guards and shell grammar | R1 (the commit hook checks a stage-0 commit's diff: no product path without an active feature, at most 3 files and 60 lines); R7 (false alarms: `rg` naming the control directory, `git config --get`, `node -e "const"`, a sanctioned reader for the Verify red excerpt); A11 (no override footer under `override: none`); A15 (`GUARD-DEVPLAN-SHELL` on `git checkout -b`); A16 (`GUARD-READ-TARGET` on the main-session model identity file); X13 (push-guard false positive on `git log` with escapes); consumer-safe-paths red (`prepare-dispatch.mjs` names `harness/`) | 1 |
| D3 | Windows and onboarding | F2 (harden the `project` folder of a Pipeline-registered Goldfish worktree; ADR by the Elephant); F3 (`core.longpaths` at onboarding on win32, preflight reports it); A4 (read-only ACL preflight, one bundled PO step with consent and restart); A12 (platform-neutral examples in the Windows templates); A20 (transient `WIN-AUTH-OPEN`); S1b (`onboarding-initial-answers-state.mjs:42`, `windows-authority-readiness.mjs:132-142`, `codex-critic-actual-fixture.mjs:229`, `guard-dispatch-budget.mjs:771`) | 1 |
| D4 | Critic lane | R3/A2 (one delta-round driver after a correction: diagnosis, skeleton, registration, preflight; generates `changedBehaviorClaims` and `pathInvariantMap` from the diff and the Spec); F5 (candidate task ids limited to the active feature and the range); F6 (Antigravity envelope carries the stripped dispatch paths; the split leaves out root `evidence/dispatch-record-*`; an untracked `--evidence` path is refused early); S7b (v1 course reader, same legacy-entry rule as S7); A18 (briefing paths validated before the dispatch); X10 (no repeated finalize preflight); the Codex sandbox route root cause, merged in from D7 ([measured causes](codex-wsl-critic-route-root-cause-2026-11-27.md): 1a the preflight payload's missing writable temp directory plus an end-to-end selection repro, 1b the strong level per the ADR draft `docs/adr/draft-codex-strong-sandbox-runtime.md`); X4 (the route is tried once at the start) | 2 |
| D5 | Dispatch and landing | R2/X5 (parallel Goldfish land on their own: shared evidence and state files leave the path comparison, or a landing queue; `GHCR-OTHER-GOLDFISH-RUNNING` no longer blocks a disjoint slice); A3 (batch `prepare-dispatch`, no ruleset lock across the batch); A1 (`--print-template` for every `prepare-dispatch` subcommand); X8 (Goldfish commit trailers pre-checked); X9 (`GUARD-ORCHESTRATOR-BUSY-POLL` clears when the child has finished); A19 (the Goldfish briefing names the closed shell grammar); A21/X15 (a RED artefact per slice in the hand-back); R13 (`set-phase` checks the briefing DoD commands too); A9 (gitleaks in the slice hand-back checks, moved from D6 because it lives in the host finalizer) | 2 |
| D6 | Security, Verify and measurement | VEP (own security outputs exempt; the missing `/evidence/` ignore line named at bootstrap and close); A14/X7 part (a medium DOM-sink semgrep finding needs a triage receipt); R11 (`gitleaks-repair-ignore` "unknown or duplicate selector"); R10 (`audit-index collect` after the close; push approval in the bundle); R9/A8 (usage ledger: a refused proof-wait opens no window; Antigravity background pairing and `PLANNER_RESPONSE.model`) | 2 |
| D7 | merged into D4 | the Elephant reproduced the root cause before wave 2, so the fix runs in D4 with the other Critic-lane items | – |
| D8 | Design, intake and readiness | R5 (present-plan runs `architecture-boundary-check --preview-prd`, blocking); R6/A10/X11 (push threat model: its project questions in the design intake, a sanctioned writer, the remote calibrated at intake); X3 (readiness asks for blocked, corrupt and deliberately cleared storage and export); A24 ("accept all recommendations" as the default answer); R12 (README and backlog in the project language); A13 (`architecture-fitness --check` exits 0 with `pass-with-unavailable` on a greenfield); F4 (mini chat route; profile change after `reopen-design`; moved from D3 because it shares `pipeline-state-c34-6.mjs` and `pipeline-state.test.mjs` with D1) | 3 |
| D9 | Roles: browser verifier, test-first marker, worktree binding | A5 (new write-free `browser-verifier` role on all three runners, registered in the dispatch guard; ADR by the Elephant); T20 (durable `testFirstBriefed` marker; close list and Critic rubric; no new gate); F2 rest (D3 stopped on it: no record binds a worktree to its dispatch; the Antigravity journal records the worktree path and branch at child admission, `lib/agy-session-dispatch.mjs` near 121 and the pretool guard, then the four-condition predicate and the hardening with `assessWindowsPrivateRoot` as read-back) | 3 |
| D10 | Architecture, last | modules A and B (split `pipeline-core-lib` in `architecture/map` by file-name pattern; per-module contract-bypass ratchet); GMWKC01 (kernel closure back to 0); T7 finding 60 in the generator | 4 |

Waves run their dispatches in parallel, each in its own scratch clone (one
Agent call per message). Every clone starts from the integration clone
`scratch/agent-out/c68-int`: HEAD plus every held patch landed so far (wave
1: S7 and S1), so every bundle is a chain slice proven against that clone.
A wave's write lists are intersected mechanically before cloning
(`scratch/c68/intersect.mjs`); a file shared between bundles goes to one
bundle only, and the later wave takes the rest. Each concurrent dispatch
binds a distinct acceptance criterion, because reservations collide per
criterion. Heavy suites belong to one bundle per wave. Landing is serial:
after the last return, each dispatch is recovered one after the other with
`goldfish-host-commit-recover`. Concurrent host commits were expected to
refuse on each other's held-patch files until D5 (R2/X5) is installed.

Wave 1 result (2026-11-27): all three dispatches landed by their own host
commits (D3 `ac465f2fc`, D2 `3d76b319f`, D1 `75eeb977f`), with no path
mismatch and no recovery needed. D1 and D2 each needed one budget grant. So
the R2/X5 refusal did not reproduce for held-patch-only returns; D5 still
traces it from the report evidence. The wave-2 integration clone is
`c68-int` at `0b7f39427` (S7, S1, D1, D2, D3). Open from wave 1, carried:
- the Antigravity copy of the A11 footer rule (`hooks/antigravity-pretool-guard.mjs:775`, Elephant);
- `scripts/export-held-chain.mjs:101` (the derived-files commit of the apply uses the elephant-generated binding, Elephant);
- R14 rest (the driver starts the proof-wait itself; the producer of `GUARD-PROOF-WAIT-COMMAND-NOT-SHOWN`), into D8;
- A20 rest (`scripts/finish-feature.mjs:629-630`, a bounded Verify producer rerun on `WIN-AUTH-OPEN`), into D6 when it fits, otherwise D8;
- F2 rest, into D9;
- registering `lib/close-critic-disposition.mjs` and `lib/stage0-commit-footprint.mjs` (Elephant, at integration).

Wave 2 result (2026-11-27):
- All three stopped at a budget checkpoint, and each got one grant. After the continuation, no new stop record appeared for D4 or D6. All three landed through `goldfish-host-commit-recover`: D4 `c79d9cbee`, D5 `2587d63ea`, D6 `149dcdb6d`.
- The wave-3 integration clone `c68-int` is at `b145596d6` (S7, S1, D1 to D6).
- The Codex sandbox now passes both preflight levels on the WSL host. A fourth strong-level cause turned up: Node's stream stdin, fixed with `readSync(0)`.
- D6 found a P0 regression from D2. The commit-time stage-0 bound refuses the consumer scaffold commit that `kickoff-design.md` prescribes. The measured scaffold commit holds AGENTS.md and `architecture/*`, which is 5 to 6 non-exempt files.
  - PO tile: the commit-time check alone exempts Pipeline-generated governance files. The Edit tripwire is unchanged.
  - Built in D11, with a register entry by the Elephant.

Carried from wave 2:
- D4 item 3, the R3/A2 delta-round driver: into D11.
- D4 item 8, X10: the replay stays refused, and the refusal names the recorded lineage. Into D11.
- The gitleaks per-hit repair hint (D6 item 3): into D11.
- The `codex-pretool-guard` suite is red on the base from the same GIT-03 fixture cause: fixed in D11.

For the Elephant at integration:
- Split the D4 held patch (1291 lines) by commit range.
- Register `lib/security-triage-receipt.mjs`.
- Amend the strong-sandbox ADR draft with the fourth cause, and rebaseline the inventory pins of the strong profile and payload.
- Sync the repository-root `templates/prompts/goldfish-task.md` with the D5 usage note.
- Accept D6's fourth own output, `evidence/security-latest.diagnostics.json`.

Wave 3: D8, D9 and the new D11 run in parallel on `b145596d6`, so C68 has 10 bundles in all.
- D11 is the stage-0 governance exemption, the gitleaks hint, the delta-round driver and X10.
- Their write scopes share no path (63 paths).

Wave 3 result (2026-11-27):
- Landed: D11 by its own host commit (`bf8427b47`), D8 (`4fc5eccad`) and D9 (`784152b14`) through the recovery route.
- The wave-4 integration clone `c68-int` is at `187382718` (S7, S1, D1 to D6, D8, D9, D11).

Carried, with a PO tile 2026-11-27 on the first point:
- D11 found that a fresh greenfield onboarding writes more files than its exemption list covers: `pipeline.user.yaml`, `project/consumer-verify.mjs`, the policy file, `README.md`, `backlog/README.md`, `VERSION`, `third-party-licenses.json`.
  - PO decision: exempt exactly the onboarding scaffold set, read from the onboarding's own constants. A pin runs a real onboarding and commits without `--no-verify`.
  - This goes to D12.
- The D8 1b profile change after `reopen-design` goes to D12.
- The D9 partials go to D13, together with the A11 Antigravity footer:
  - the per-call write confinement of `browser-verifier`;
  - its Codex agent;
  - the T20 close list;
  - the F2(a) worktree record and its caller.
- D10 also takes the registrations of the wave 1 to 3 files, the root `goldfish-task.md` sync and the `SHIPPED_AGENTS` pin.
- GMWKC01 moves after wave 4, because D12 and D13 add import edges.

Wave 4: D10, D12 and D13 run in parallel on `187382718`. Their write scopes share no path (47 paths).

Wave 4 result (2026-11-27):
- Landed: D12 by its host commit (`018042ec5`), D10 (`78d1ae3fd`) and D13 (`029f3659c`) through the recovery route.
- Integration clone `c68-int` `beb10a2ab`: wave 4 plus the coordinator's registrations.
  - Four suites added to the inventory and the Verify list.
  - CMI025 to CMI034.
  - The browser-verifier confinement comment.
- Green on the integrated tree:
  - the Antigravity pretool suite;
  - `pipeline-state`;
  - the suite registration check;
  - the boundary-check suite;
  - `dispatch-policy`.
- Red on the integrated tree: the contract-bypass ratchet, with 8 new edges (1 production, 7 test files).
- PO tiles (register entries in `docs/state.md`):
  - the ratchet blocks on production imports only;
  - the baseline is re-recorded once after the split;
  - a Codex browser-verifier with workspace-write;
  - F2(a) is built now.

Wave 5: D14 and D15 run in parallel on `beb10a2ab`. Their write scopes share no path (53 paths).
- D14: the production-only ratchet, the one production edge, the matcher wildcard, the `pipeline-core-lib` split, and one baseline re-record.
- D15: the Codex browser-verifier agent, and the F2(a) child-to-dispatch binding.

Wave 6: GMWKC01, the kernel closure over every new hook import edge. Then the coordinator:
- split the D4 patch;
- add the fourth cause to the Codex ADR draft;
- run the heavy suites, then the rehearsal.

The export stays held until the PO's reports are in.

Criteria:

| Bundle | Criterion |
| --- | --- |
| D1 | AC-264 |
| D2 | AC-239 |
| D3 | AC-274 |
| D4 | AC-142 |
| D5 | AC-224 |
| D6 | AC-249 |
| D7 | AC-245 |
| D8 | AC-191 |
| D9 | AC-146 |

## Elephant stage-0 work (no dispatch)

- ADRs and register entries:
  - SIG (two signatures at the end, superseding ADR-0123's fold);
  - A5 (browser-verifier role);
  - F2 (worktree ACL hardening);
  - TN1C (owner-less terminal advance);
  - drafts for A6 (sandbox for `stakes: critical`), X6 (event stream) and X7 (effort profile per risk), built in C69.
- Briefing and slice files, integration clone, chain export, rehearsal.
- Small doc-only fixes found while scoping (fixed directly, listed in the chain notes).

## Order and gate

1. Waves 1 to 4.
2. Integration clone with all held patches.
3. Targeted suites per bundle, then `post-sitting-checks`.
4. Chain export and rehearsal; then the PO apply, the stamp and the
   install.
5. Full Verify only after the PO confirms the install. Critic stays
   suspended for Alfred.

The export stays held until the PO's further reports are in.
