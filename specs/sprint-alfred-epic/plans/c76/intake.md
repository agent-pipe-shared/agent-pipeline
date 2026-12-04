# Candidate 76 intake

Base: `fc1cf868b` on `feat/sprint-alfred`. This is the C75 squash commit `80cc5ca34` plus its stamp, pushed by signed checkpoint on 2026-12-04. Installed version: `0.7.0+claude.20261204053654.80cc5ca`.

## A. Findings from the C75 push session (2026-12-04)

| ID | Where | Observation | Code check | Class |
|---|---|---|---|---|
| P-1 | Claude/WSL, resumed session (same transcript file) | `proof-wait.mjs` was refused with `GUARD-PROOF-WAIT-COMMAND-NOT-SHOWN` four times in a row. Twice the poNow sentence and the full `authorize-critical ... --kind push` block were in the reply text right before the call; the second call went out with no new text, and the refusal said so correctly. The PO had to report "done" by hand, which the flow says should never be needed. | Measured in the session jsonl: neither text that preceded a tool call was ever written to the transcript. Only the turn's final text (after the last tool call) is there. The guard checks the transcript for the signing command, so on this host build its check cannot pass while the text and the wait are in one message. The "within 4 s" wording is misleading, because the text never arrives. Earlier occurrences of the same refusal sit near the start of the same transcript. | bug: the proof-wait admission depends on transcript persistence the host does not provide. Decide another route (for example the wait admits once the request file exists and the signing command was emitted by `push-prepare` in this turn), RED case first |
| P-2 | Claude/WSL | The first push try failed with HTTP 403. The active `gh` account (`roaspeci`) has no write access, while a second logged-in account (`agent-pipe-shared`) has it. `push-prepare` reported ready because it does not check the transport credential. The PO switched accounts with `gh auth switch`, and the same approval was then used to push. | Push-flow doc: the transport credential is not the approval proof, and the agent asks the PO one question. That route worked. | refusal text / readiness hint, minor: decide whether `push-prepare` should name the active credential before the signature |

## B. GitHub `cross-platform-smoke` on the pushed C75

Run 47277616013, on `fc1cf868b`. The C75 fixes CI-1, CI-2 and CI-3 hold. Ubuntu is GREEN in all 12 steps, the first fully green platform since at least 2026-11-24. Windows now passes step 1 and macOS steps 1-3. Each still stops at its next step, so the steps behind are still unseen: Windows steps 3-12, macOS steps 5-12.

| ID | Platform | Step | Observation (from `gh run view 47277616013 --log-failed`) | Probable cause (to confirm with a RED case) | Class |
|---|---|---|---|---|---|
| CI-4 | windows-latest | Passive host read boundary (2nd) | `lib/passive-read-policy.test.mjs`: 10 cases red. Every recursive-screen case returns `false` where `true` is expected, from `:33` and the C22B grep screen cases `:484-:628` through the T-CI1 parity pin `:652` ("an ordinary tree is admitted"). Separately, `:86` fails with `ENOENT mkdtemp '\var\tmp\passive-root-interop-XXXXXX'`. | The fixtures sit under `os.tmpdir()`, which on a Windows runner is `%LOCALAPPDATA%\Temp`. `passive-read-policy.mjs:412-416` puts `APPDATA` and `LOCALAPPDATA` among the protected credential roots on win32, so every fixture lies inside a refused root. The `:86` case hard-codes the POSIX `/var/tmp`. Most likely a test defect: on win32 the fixture base has to lie outside `LOCALAPPDATA`, and the `/var/tmp` half has to be POSIX-only. Also decide whether a real Windows session should be able to grep under `%TEMP%`: today it is refused as a credential root. | test defect (likely) plus one product question |
| CI-5 | macos-latest | Restricted governance store and Windows fsync (4th) | `lib/governance-event-store.test.mjs`: many cases fail with `WorktreeLifecycleError WT-PATH-ALIAS` ("repository path must be addressed by its physical path"), raised from `fixtureRoot` `:96`. | `fixtureRoot` (`:93-96`) runs `git init` under `os.tmpdir()`, which is a link on macOS (`/var` -> `/private/var`). The same class as CI-2: the fixture must be taken at its realpath. | test defect |

Each fix can uncover the next red step behind it, so every fix round needs a new CI run.

**All-steps run 47284411264 (`ab6401ed8`, `if: !cancelled()`):** Ubuntu green; macOS 83 failing cases in 6 steps, Windows 71 in 10 steps. The triage, grouped CI-G1 to CI-G10, is in [ci-triage.md](ci-triage.md). Slices:
- CI-A1: fixture roots for G1, G2 and G5;
- CI-A2: the governance-store fixtures (G1, G7) plus the product containment check (G8);
- CI-A3: the passive-read fixtures (G3, G5);
- CI-B: the product journal mode bits (G6);
- CI-C: reason codes for G9 and the openssl lever for G10.

Open PO question from the triage (CI-G3): the live named exception NE-5 (`AppData/Local/Temp`, until 2027-04-22) admits single-file and non-recursive reads under `%TEMP%`, also of a declared key directory that sits there. Only recursive reads are refused. This needs a decision against the 2026-12-04 tile "%TEMP% stays refused".

## PO tiles 2026-12-04 (morning)

| Question | Decision |
|---|---|
| Push the all-steps workflow (`b80674675`) now, so one CI run shows every red step | yes, push now (one more signature) |
| CI-4: should a Windows session read or grep under `%TEMP%` (inside `%LOCALAPPDATA%`, a protected credential root)? | no, it stays refused. Only the tests move their win32 fixture base outside `%LOCALAPPDATA%` |
| Is C76 the 0.7.0 release candidate? | open: decided on the basis of the C76 results |
| Critic | stays paused (also before the release). The release record must give the reason under ADR-0110 |
| NE-5 (afternoon): does the live exception for single-file and non-recursive reads under `%TEMP%` conflict with "stays refused"? | keep the exception until it expires. "Refused" means the recursive search, as today. No code |
| P-2 (afternoon): should push-prepare name the active push credential before the signature? | yes, as a notice only: name the active gh account and the remote owner, never block. C77 |

## C. Carried from C75 (intake "Open" and follow-ups)

- `mkdir` of a protected test path is not yet judged by the protected-test-path rules.
- The PowerShell aliases `md` and `mkdir` are not covered.
- The stop notice does not yet print the drift cause of a commit that did not land.
- An end-to-end inspect fixture for AN.
- The Windows proof of AH, AL and AM in the next Windows greenfield run.
- Full Verify on the installed C75: run, see section D.

## D. C75 Full Verify after install (2026-12-04, commit `fc1cf868b`, clone `~/fvc/c75`, label `fv75`)

The run had 1327 steps, 12 of them red, and took 6324 s. Each red step was rerun alone (`scripts/clone-slice/rerun-reds.mjs`, label `fv75r`). All 12 stayed red, so none is caused by load. None was red in the C74 Full Verify (section F of the C75 intake).

| Id | Suite(s) | Cause | Class | Slice |
|---|---|---|---|---|
| FV75-1 | `sync-spawn-stdin-check` | new synchronous spawns with a stdin pipe: `onboarding-init.mjs:76,293`, `native-goldfish-host-state-part-3.mjs:31`, `run-audit-manifest.mjs:53,153` | C75 regression | FV-A |
| FV75-2 | `pin-onboarding-test-runner-reports-async-pass-before-settlement-tests` | `toolchain-preflight.mjs` now imports `po-human-approval.mjs` and `check-clone-provisioning.mjs`, which are missing from the scanner fixture copy list | pin follows code | FV-A |
| FV75-3 | `pin-greenfield-machine-output-and-skill-budget-tests` | `references/happy-path.md` is 34281 B against its 32768 B bound | C75 regression (size) | FV-A |
| FV75-4 | `verify-case-completion-registry-tests` VCR01 | a stale pinned count; the CLI reports the registry valid (397 entries) | restatement | FV-A |
| FV75-5 | `signed-spec-descriptor-tests` SSD001, `architecture-baseline-tests` 7.12-7.13d | `ENOENT .../docs/adr/draft-method-egm.json`: the create-adr draft sidecar is not where it is read | C75 regression, cause open | FV-B |
| FV75-6 | `pipeline-state-tests` PS14c/f/h | `set-phase implementation refused: 2 open points` in the F1 integration fixture | C75 regression, cause open | FV-B |
| FV75-7 | `verify-suite-append-history-check`, `-tests` | `VSA-PRIOR-ENTRY-CHANGED` at `80cc5ca34`: the squash folded commits whose in-place registry changes were recorded per commit | squash side effect | FV-C |
| FV75-8 | `codex-isolated-critic-protected-preimage-tests` | `skills/critic-review/SKILL.md` changed in C75; the protected preimage pin holds the old digest | re-pin (protected, PO applies) | FV-C |
| FV75-9 | `product-capability-inventory-tests`, `pin-capability-inventory-checker-is-red-at-head-tests` | the inventory `sourceBaseline` commit is no longer an ancestor of HEAD (replaced by the squash) | squash side effect, derived file | coordinator: `scripts/refresh-derived-files.mjs` on the chain clone |

Hazard for future squashes (FV75-7, FV75-9): a squash before push breaks every record bound to a commit in the squashed range. After a squash, and before the stamp, re-record the verify-suite history entry for the squash commit and rebaseline the inventory.

## E. Build round state (2026-12-04)

- In the chain clone `scratch/clones/c76`: P1, FU2, CI-A1, CI-A2, CI-A3, CI-B and CI-C; FU1 partly (the PowerShell `md`/`mkdir` part).
- FU1 part 1 (mkdir of a protected test path) needs `lib/protected-test-paths.mjs` and follows as FU1b on the FU1 base.
- FV-A, FV-B and FV-C are briefed.
- All 12 slices integrated (FU1b on the FU1 base). FV-B found that every red it owned was a stale fixture: since C75, the draft move to `docs/adr/materialized/`, the GW-17 scanner default and the GW-12 review receipt. It also fixed HL-2 and HL-3, which the test-in output filter had hidden.
- Integrated chain `scratch/clones/c76`:
  - `post-sitting-checks` 10 of 10;
  - `check-sync-spawn-stdin` pass;
  - `check-verify-suite-append` `VSA-HISTORY-APPEND-ONLY-RECORDED-RESTORATION`, 137 commits checked;
  - 29 changed or formerly red suites green, including guard-lifecycle-ready (472 pass, 3 skipped), onboarding-init (87 of 87) and po-human-approval (278 of 278).
- Exported as `held-patches/c76-chain` with 12 patches and `po-apply-0.7-candidate76.sh`. The rehearsal applied all 12 with `git apply --binary --index` onto the HEAD after the export. That changes exactly the 48 expected files; no product path differs between the chain base and that HEAD.
- Open: the PO apply, then stamp, install and Full Verify after install. A signed push follows for the Windows and macOS CI run, which proves CI-A1 to CI-C. Critic paused; PO acceptance.
- Measured process slip: three new slice files were written into the tree while Goldfish ran. They broke one host commit (CI-A1, NATIVE-HOST-COMMIT-PATH-MISMATCH), which landed on retry. FU2's first hand-back was invalid JSON, so its deliverables landed through `goldfish-host-commit-recover.mjs` (orchestrator-attested record).
