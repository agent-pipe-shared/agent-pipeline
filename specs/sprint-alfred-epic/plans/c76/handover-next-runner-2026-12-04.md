# Handover to the next runner — candidate 76 (2026-12-04)

Branch `feat/sprint-alfred`, remote `origin`. This file holds the detail behind the C76 sentence in `docs/state.md`. The scope and triage are in [intake.md](intake.md) and [ci-triage.md](ci-triage.md). A different runner takes over from here. It bootstraps with `/pipeline-core:pipeline-start` and then reads this file.

## Where things stand

| Item | State |
|---|---|
| C75 | Applied, squashed by the PO (`80cc5ca34`), stamped (`fc1cf868b`), installed as `0.7.0+claude.20261204053654.80cc5ca` and pushed by signed checkpoint. |
| CI on C75 | The all-steps run 47284411264 on `ab6401ed8`: Ubuntu green, macOS 83 failing cases in 6 steps, Windows 71 failing cases in 10 steps. C76 fixes these, but no CI run has proven that yet. |
| CI on C76 | Run 47503440664 on `bcfb67cd4`: Ubuntu green. macOS has 3 red steps (was 6): hook install `PU-ALIAS` instead of `GHS-BASELINE-MISSING`, signing key reuse, and two C21F print/wait cases (the proof-wait goes in C77). Windows has 8 red steps (was 10); their logs are not read yet. |
| C76 build | All 12 slices are integrated and green on Linux. The chain is exported (`67b581fd6`) and the rehearsal was clean. |
| C76 apply | **Applied by the PO on 2026-12-05.** The 12 patches are `47e194f0e`..`70e0f5b53`, followed by the augmentations `93bc0b117` and the derived refresh `d89165de1`. They changed 49 files, the 48 of the rehearsal plus the augmentations. `post-sitting-checks` passed 10 of 10 on the main tree. |
| C76 stamp | `53f7c8355`, `0.7.0+<runner>.20261205021108.d89165d`. |
| Install | **Not done yet** (step 3 below). |
| Local vs. origin | **Pushed 2026-12-05** by signed checkpoint (`ab6401ed8..bcfb67cd4`). **Publication:** refs/heads/feat/sprint-alfred on remote origin holds bcfb67cd4d27, read back 2026-12-05T09:17:07.486Z (confirmed). |
| Goldfish | None in flight. |
| Critic | Paused by PO decision; the release record must give the ADR-0110 reason. |
| Full Verify after install | Not run for C76. |
| PO acceptance | Pending. The PO decides on the C76 results whether C76 becomes the 0.7.0 release candidate. |

## C76 content (apply order)

Apply script: `specs/sprint-alfred-epic/evidence/held-patches/c76-chain/po-apply-0.7-candidate76.sh`. Its base is `ab6401ed8`, and the export commit is `67b581fd6`. Each patch has its own notes and check under `evidence/held-patches/c76-*`.

| Step | Patch | What |
|---|---|---|
| 01 | CI-B | Product journal mode bits (CI-G6). |
| 02 | CI-A2 | Governance-store fixtures (G1, G7) and the product containment check (G8). |
| 03 | CI-A3 | Passive-read fixtures (G3, G5). On win32 the fixture base now lies outside `%LOCALAPPDATA%`. |
| 04 | CI-C | Reason codes (G9) and the openssl lever (G10). |
| 05 | P1 | The proof-wait admission no longer depends on host transcript persistence (push-session finding P-1). |
| 06 | CI-A1 | Fixture roots for G1, G2 and G5. |
| 07 | FU2 | The Goldfish stop notice names the host-commit drift cause and the sibling. |
| 08 | FU1 | The PowerShell `md` and `mkdir` aliases are judged. |
| 09 | FV-C | The verify-suite history entry for the squash commit, and the critic-review preimage re-pin (protected). |
| 10 | FU1b | `mkdir` of a protected test path is judged by the protected-test-path rules. |
| 11 | FV-A | Sync-spawn stdin (FV75-1), the async-pass copy list (FV75-2), `happy-path.md` split into `references/release.md` (FV75-3) and the VCR01 counts (FV75-4). |
| 12 | FV-B | Stale fixtures after the C75 draft move, the GW-17 scanner default and the GW-12 review receipt (FV75-5, FV75-6), plus HL-2 and HL-3. |

After the patches, the script commits the case-completion augmentations, runs `scripts/refresh-derived-files.mjs` and commits the derived files. That refresh rebaselines the inventory (FV75-9).

**Checks on the integrated chain clone:**
- `post-sitting-checks` 10 of 10;
- `check-sync-spawn-stdin` passes;
- `check-verify-suite-append` OK (137 commits);
- 29 changed or formerly red suites green, including guard-lifecycle-ready (472 pass, 3 skipped), onboarding-init (87 of 87), po-human-approval (278 of 278) and guard-devplan (674 of 674).

**Rehearsal:** all 12 patches applied onto `67b581fd6` with `--binary --index` and changed exactly the 48 expected files. No product path differs between `ab6401ed8` and `67b581fd6`.

## Next steps, in order

Steps 1 and 2 were done on 2026-12-05.

PO decision of 2026-12-05: before step 3, the Elephant waits for the intake of the three running 070-series greenfield reports (Claude on Windows; Codex and Antigravity on WSL). Those reports set the next steps. After the intake, the Elephant updates the repository (intake, state, handover) and then the push follows. The watch tool is `scripts/greenfield-watch/gf-reports.mjs`. The three reports arrived on 2026-12-05, and their intake is [C77 intake](../c77/intake.md). Per the PO, the C76 push comes next; install and Full Verify follow it.

Later on 2026-12-05 the PO added three decisions (C77 intake, section F):
- the reports are committed as evidence under [evidence/greenfield-070-16](../../evidence/greenfield-070-16/README.md) and pushed with C76;
- **the first task of the next runner** is to triage the three reports again, in full, for toil, findings, improvements and good new requirements, and to implement them;
- the proof-wait is dropped; a signature handoff ends with the signing command printed for each platform.

The PO signed the first push preparation, but its proof expired at 04:05 UTC before the push ran: the proof-wait could not start (P-1, C75 installed), and the signature was not reported in chat within the window. A second preparation expired at 08:48 UTC. The third was signed and pushed (see the table). The PO decided the open C77 tiles on the same day (C77 intake, section D). Next: read the CI run on `bcfb67cd4`, then install C76 and run the Full Verify after install, then the next runner's first task.

1. **PO:** run the apply script from the repository root:
   `bash specs/sprint-alfred-epic/evidence/held-patches/c76-chain/po-apply-0.7-candidate76.sh`
   The patches touch protected plugin source and test paths, so only the PO applies them.
2. **Agent:** stamp with `node scripts/stamp-candidate.mjs --dry-run`, then run it without the flag. Commit the three manifests with the trailer `Checkpoint-Intent: stage-0-candidate-stamp`.
3. **Agent:** install the plugin from the checkout per `docs/claude-local-plugin-development.md`: sync the local marketplace copy, update the plugin for the runner, and read the version back from the manifest. Refresh the mandatory hooks if bootstrap asks for it.
4. **Agent:** run the Full Verify after install. First build a clone outside the repository with `node scripts/clone-slice/mk-fv-clone.mjs <dir-outside-repo> HEAD`. Then run `node scripts/full-verify.mjs <dir> <label>`, which takes about 1 h 45 min. Rerun each red step alone with `scripts/clone-slice/rerun-reds.mjs` and triage it against the C75 FV table (intake section D). Never run two heavy suites at once.
5. **Agent prepares, PO signs:** a signed checkpoint push of `feat/sprint-alfred` to `origin`, following `docs/push-release-flow.md` ("Feature-branch checkpoint"):
   - `push-prepare.mjs --checkpoint`;
   - the PO's one `authorize-critical --kind push` signature;
   - `approve-push`, then the push, then `publication-readback`.

   The checkpoint lane requires the pushed HEAD commit to carry exactly one `Checkpoint-Intent:` trailer, and the tree must be clean. The stamp commit carries one, but the docs commits after it may not. So the last commit before the push needs the trailer: commit the FV record with one, or add a final commit that has it. Do not amend.
   The signature binds HEAD, so nothing may be committed or written to the tree until the push returns. Before the push, check that the active `gh` account has write access to the remote; the first C75 push failed with HTTP 403 on the wrong account (P-2).
6. **Agent:** read the `cross-platform-smoke` run on the pushed head (`gh run view <id> --log-failed`). It is the first proof of CI-A1 to CI-C on Windows and macOS. Each fix can uncover the next red step, so expect another fix round.
7. **PO:** the release decision, made on the C76 results (FV, CI, greenfield).

## Rules that bind this work

- Plugin source and protected test paths change only through the held-patch chain, and the PO applies it. The agent never edits `guard-push.test.mjs`, `guard-push-v2.test.mjs` or `guard-git.test.mjs`.
- No push without a signed approval. Never force-push or rewrite history; a squash is the PO's own step.
- After a squash and before the stamp, re-record the verify-suite history entry for the squash commit and rebaseline the inventory (FV75-7 and FV75-9 hazard).
- No tracked or untracked tree writes and no main-repository commits while a Goldfish runs. A file written during a run broke one host commit (CI-A1, NATIVE-HOST-COMMIT-PATH-MISMATCH).
- Run heal only when no Goldfish is in flight: `routine-repair.mjs run heal --no-goldfish-running`.
- Commit trailers are only `AI-Assisted: true` plus `Dispatch: stage-0 (elephant)`, or `Dispatch: <ID> (goldfish)` for a dispatched Goldfish.
- `docs/state.md` stays at or below 30000 bytes.
- Never push the local branch `backup/c75-unsquashed` or anything from the clone `scratch/clones/c75ci`.
- Every report names the GitHub CI status, the Full Verify status, the paused Critic and the pending PO acceptance. Never call anything "done" while one of them is open.
- Every open decision goes to the PO as a tile.

## Machine-local material (not in git, only on the build machine)

These are for reference only; the next runner does not need them to continue.
- `scratch/clones/c76`: the integrated chain clone.
- `scratch/agent-out/c76-*`: briefings, packages and commit messages.
- The C75 Full Verify clone outside the repository. Its run record is `evidence/verify-latest.json` (labels `fv75` and `fv75r`).

## Carried to C77

The full list, including the findings of the 070_16 greenfields, is in [the C77 intake](../c77/intake.md).

- P-2 (PO tile 2026-12-04): `push-prepare` names the active `gh` account and the remote owner before the signature, as a notice only, never a block.
- `po-human-approval.test.mjs` `outsideRepositoryTemp` (`:96`): a follow-up from CI-C.
- An end-to-end inspect fixture for AN.
- The Windows proof of AH, AL and AM in the next Windows greenfield run.
- Whatever the C76 Full Verify and the next CI run turn up.

## Decided (PO tiles 2026-12-04)

- The all-steps CI workflow was pushed.
- `%TEMP%` stays a refused credential root on Windows for recursive search. NE-5, the live exception for single-file and non-recursive reads, stays until it expires on 2027-04-22.
- The release is decided on the C76 results.
- The Critic stays paused, also before the release.
