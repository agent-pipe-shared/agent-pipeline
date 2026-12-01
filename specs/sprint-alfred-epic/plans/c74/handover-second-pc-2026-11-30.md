# Handover to the second PC — candidates 73, 73b and 74 (2026-11-30)

Branch `feat/sprint-alfred`, push remote `upstream` (the `origin` fetch is broken on this machine). This file is the detail behind the
C73/C74 line of `docs/state.md`; the release chain itself is the record.

## Where things stand

| Candidate | Content | State |
|---|---|---|
| C72 / C72i / C72b | see `specs/sprint-alfred-epic/plans/c72/decision-ledger.md` | applied and stamped (72b `ad02876ef`) |
| C73 | 56 patches: the buildable findings, toils and optimizations of the C72 reports, greenfield runs and transcript analyses (the rest is listed under "Not in C74" below) | applied by the PO, stamped `3bbc403cb` (`20261130203744.6ea2b97`) |
| C73b | NGPS quick fix: bounded re-read at the reader, case NGPS5, private temp root for the inventory-reuse suite (3 patches) | applied by the PO (`fe7bfcd77`); not stamped on its own, the C74 stamp covers it |
| C74 | 15 patches (below) | applied by the PO 2026-12-01 (head `2dc3985de` after two derived-file commits); stamped in the commit right after the docs commit that records this, which is the push checkpoint |

Installed plugin on this machine: still 72i (`ff9a0e8`). One install after the C74 apply covers C73, C73b and C74.

## C74 content

Apply script: `specs/sprint-alfred-epic/evidence/held-patches/c74-chain/po-apply-0.7-candidate74.sh` (base `df6f7a970`, export commit `0e44fe820`, W5 added in `d93d04716`).

| Patch | What |
|---|---|
| W1 | Antigravity envelope carries the plugin-view row; prepare-dispatch warns once per session; proof-wait prints the signing command as its first stderr line |
| W4a | `repository-mode-promote.mjs --help` exits 0; a declined Pipeline prints its re-open route |
| W2 | a lock that cannot be created (EROFS/EACCES/EPERM) is `SDC-AUTHORITY-UNAVAILABLE` / `registry-lock-create-failed`, not `SDC-LOCK-HELD`; the native publish unlinks its temporary entry right after the link, so a parallel reader never sees a second hard link (the measured NGPS cause; case NGPS6) |
| W3 | `lib/governance-scope.mjs` loads its two enrollment modules at first use: a light hook call (SendMessage, WebFetch) 325 -> 83 ms; case LAT-4 |
| VCR01 | counts NGPS6 (58 -> 61) |
| W4b | the close fills `telemetryRun` from the usage ledger and names its push target with the exact push-init command; `push-init --target` answers it from local git configuration without probes; one correction-notice rule (`correctionNoticeOnce`) for the delta round and module further attempts |
| stage-0 | prepare-dispatch passes the root's notice store (the module notice is shown once per round) |
| stage-0 | the push-target reader moved to the import-free `lib/push-destination-policy.mjs`: W4b had made the never-liftable `push-init.mjs` import `finish-feature-close-messages.mjs` (kernel closure GMWKC01 red, 6 violations); VCR01 counts SC47 (329 -> 332) |
| W5 | C62: a Critic child reuses its parent's continuity read through a sealed record `scratch/preflight-continuity-reuse.json` (sha256 over root, plugin version, ruleset identity, age at most 1 h, parent status ready; it skips only the advisory decision-continuity observation, never a gate); F:25: the preflight entry always ends with one JSON line (normal, refused, thrown); denial telemetry loads the intake checkpoint at first use (LAT-5); the guard admits exactly `push-init --target --root <root> [--by <name>]` (3 spellings admitted, 15 refused) |
| W6 | the Critic-child reuse record moved into the private tree under the Git common directory (one shared path helper for read and write); a validly sealed `scratch/` record is ignored; outside a repository no record and a full read; every earlier invalidation still forces the full read (case C74-W6-REUSE-PRIVATE) |
| W8 | `critical-action-authorization.test.mjs` (1520 lines, 83 cases) split verbatim into three topic suites (push 27, deploy-residual 25, closed-feature 31) plus a fixtures module; registration and case-completion rows moved |
| W7b | the Antigravity pretool hook writes the opt-in latency line (runner antigravity); the once-per-session warning keys by UTC day when there is no session id (Antigravity CLI); AG6a pin: no PowerShell form starts with `& "`; the PowerShell-5 `&&` refusal no longer offers the `&&` chain as admitted; CX9: every sourced stale-Verify wording pinned (all were already recognised); `triageLimitSentence` counts the earlier-accepted and `--open-check` lines (wired in finish-feature); a wrong S4b comment in `feature-package-registration-support.mjs` corrected |
| stage-0 | the two new W7b suites registered (`harness/verify-suites.json`, capability inventory) |
| W9 | G12a gap closed (Elephant decision, no gate changed): a native stop writes its finisher marker right after the private observation with a phase (observed, record-published, releasing); a stop failing before its release leaves that marker, and the finisher heals it like a lost release when the record is provable, else leaves it to the repair route and names why (cases NGPS1C, NGPS1D) |

Checks: rehearsal on a fresh clone of `0e44fe820` exit 0; on the rehearsal tree `post-sitting-checks` 10/10, kernel closure 11/11, case completion 32/32. In the integration clone: NGPS suite three concurrent runs 8/8 each; latency 4/4, governance-scope 33/33, prepare-dispatch 94/94, finish-feature 226/226, push-init 66/66, push-destination-policy 6/6, usage-ledger 62/62, critic-delta-round 40/40, slice-queue 47/47, module-slice-proposal 24/24, c73-guard-follow-ups 15/15, critic-briefing-build 31/31, signed-proof-wait 16/16, c73-wiring-follow-ups 13/13, session-authority-lock-wait 11/11. Full Verify: not run (after install). Critic: paused for Alfred.

## Power loss during the C74 build

The PC lost power while W2, W3 and W4b ran. Recovery, for the record:

- main repository `git fsck --connectivity-only` clean;
- host commits recovered with `goldfish-host-commit-recover.mjs plan/apply` (W2 `ccefd6c5d`, W3 `b0e7a844a`, W4b `6a4848a3e`);
- the W3 held `.patch` was written as 0 bytes and the W3 slice clone's object store is corrupt; its working tree was intact, so the 21-line diff (governance scope + LAT-4) was carried into the integration clone by hand and re-tested, and the held `.patch` was rebuilt from that integration commit with `scripts/clone-slice/save-patch.mjs` (`apply --check` on the C73b clone exit 0; its held check 3/3);
- the armed registry members were retired with `routine-repair.mjs run heal --no-goldfish-running` (status `healed`).

## Not in C74 (carried to C75)

- Read/Bash/Edit hook latency (measured by W6, a design change of the guard kernel): every lifecycle-ready call runs `requireProjectOnboardingReady` (`lib/guard/lifecycle-gate.mjs:72`), and `lib/project-onboarding-ready-gate.mjs:7-17` imports `project-onboarding-v3.mjs` statically and derives constants from it at load (also reached through `lib/guard/constants.mjs:7` and `powershell-dialect.mjs:18`). Lazy imports in `evaluate.mjs`/`command-catalogue.mjs`/`denial-telemetry.mjs` alone gain nothing (tried and reverted). The gate calls `inspectProjectOnboardingV3` itself on every such call, so lazily derived constants alone gain nothing either; a real gain needs a cached readiness receipt the fail-closed gate trusts between calls, which changes when that gate refuses. That is a gate-semantics decision for the PO (tile for C75), not taken unattended; no gain claimed for Read/Bash in C74.
- C62 binding: the reuse record is in the private tree now (W6); it stays a self-sealed digest, not a keyed one.
- F:25: the preflight now always ends with a JSON line, but if a runner kills it at about 15 s nothing can print; whether that happened is not determinable from the finding.
- B17: the Antigravity Stop payload needs a live measurement before a hook change.
- Review notes, since the Critic is paused: W5's LAT-5 case was written after the implementation (not RED first); commit `6ff81a926` (stage-0) touches 4 files and moves code into the never-liftable kernel module `lib/push-destination-policy.mjs` together with a VCR pin; the prepare-dispatch notice-store fix (`524fa728d`) has no own test case.
- From the C72 line: the sync-spawn ratchet measurement after apply is still open (kernel closure, boundary check and inventory pin are green on the C74 rehearsal tree).
- From the final coverage audit after W1-W6 (`scratch/c73/coverage-audit-c74.md` on the build machine; buildable items went into W7b/W8). G12a: built as W9. Decided-not (Elephant, measured): one Critic finalization request per folder; C73 FE1 already holds the repository-wide lock only for the short window before `scratch/session-critic-finalization-request.json` is written, so prepares already run side by side, and a per-folder path would touch about 20 live files (guard tests, runbook, templates, skills) for that window only. W9 follow-up: NGPS5 is timing-sensitive to heavy cases run after NGPS6 (the suite runs each case twice); a stop dying after the association write but before the releasing rewrite is not covered. Design decisions: B27 enforcement half, a dispatch gate comparing the envelope's plugin view with the installed one (gate semantics); AG10, `usage-ledger --run --runner antigravity` refuses `antigravity-brain-not-listable` (needs a brain read authority), so C47 telemetry stays empty on Antigravity. PO tile: D1 serial-depth approval kind (C72b-d1 refuses `*-PO-REQUIRED`, no record route). Measure: AG11 (AGY hand-built dispatch arguments), C10 (Windows shell friction), D4 (C30I-S6 reds watch), admin-overhead re-measure (next greenfield), F:190 (AGY close never runs its `commit-required` step itself; needs an AGY transcript), the B13 latency line on live Codex/AGY. Decided-not: HOMEDIR retarget of `dispatch-briefing-support-2.mjs:12` (measured, removes no module, C73 G5).
- Doubtful "fixed" claims (verify live): C42/C26 (no timed status line to the PO while a Goldfish runs), AG10/C47 on Antigravity, CX14d root cause not reproduced, CX5 not run on live Codex, W2 EROFS/EACCES/EPERM only by replacing `openSync`, C62 gain unmeasured, F:134 derived from code not transcript, S4c counting unit, the NGPS 2-of-6 rate not re-measured, AG1 not proven on a live Windows Antigravity host.
- PO tiles still open: T-S1b, T-S7, RED block/warn, git grep backslash, commandIsGitPush B, `python -c`, ADR-0119 D4, AG8 `specs/*`, C9 consent widening, C28.
- Measure-only: CX16/21/22/24/25, AG9, E-1 Codex/AGY live run, Windows EPERM.

## Next steps, in order

1. PO (done 2026-12-01): `bash specs/sprint-alfred-epic/evidence/held-patches/c74-chain/po-apply-0.7-candidate74.sh`.
2. Elephant (done 2026-12-01): `node scripts/stamp-candidate.mjs --dry-run`, then without the flag, commit with `Checkpoint-Intent: stage-0-candidate-stamp`.
3. Push of `feat/sprint-alfred` to `upstream` through the checkpoint lane (`docs/push-release-flow.md`, "Feature-branch checkpoint"): `push-prepare.mjs --checkpoint` prints the PO's one `authorize-critical --kind push` signature, then the agent's `approve-push`, then the exact push. The signature binds HEAD: nothing is committed after it.
4. On the second PC: pull, install the plugin from the checkout (`docs/claude-local-plugin-development.md`: sync the local marketplace copy, update the plugin per runner, read the version back from the manifest), bootstrap; Full Verify after install in parallel with the next greenfield test; Critic paused for Alfred; PO acceptance pending.
