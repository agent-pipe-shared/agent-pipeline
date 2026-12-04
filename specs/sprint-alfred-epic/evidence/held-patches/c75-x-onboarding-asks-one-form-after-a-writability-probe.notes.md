# c75 X — the first onboarding round is ONE form (consent values, intake, approval, author and actor with git-config proposals to confirm), after a probe that Git, the Pipeline state folder and scratch are writable

Saved against the clone base 85ea35d55 (C75 chain applied). `git apply --check` against the real HEAD exits 0 (printed by the save step), but that is textual only: the patch DEPENDS on C75 J (`proposedGitAuthor` and `withAuthorPrefill` in `lib/project-onboarding-v3-author-identity.mjs`, absent from the real HEAD), so on the real HEAD the patched driver would fail at import. Land it after J.
The criterion binding is AC-264, the closest existing accepted criterion; the PRD and the Spec are unchanged.

## What it adds

- `lib/onboarding-init-first-form.mjs` (new): the actor label is part of the first-round form also when `git config` already resolves the author (it was missing there, so it would have needed a later question). `git config` (repository-local, then global) is shown as a PROPOSAL: `reviewedDefaults.gitAuthorName/gitAuthorEmail/pipelineActorLabel` with `requiresConfirmation: true`, mirrored as `proposed` plus `requiresConfirmation` on the matching `fieldsAtOnce` entry. `default` is unchanged (null; "none" for the actor), the proposal never enters the command, nothing is recorded unless the human confirms or corrects it (EL-36). `withPipelineActorAsk` moved here from the driver (generalised: no author input needed).
- `lib/onboarding-writability-probe.mjs` (new): one file `.pipeline-write-probe-*` is created and removed in `.git`, `.git/objects`, `.git/refs`, `.git/agent-pipeline` (the Pipeline state/registry parent), `project/` and `scratch/` (each only where it exists; a missing `.git`/`scratch` is covered by one probe of the project folder). EPERM, EACCES, EROFS give one typed stop `outcome: "writability-required"` with `writability.causes[{target,path,cause,meaning}]`, the repair for the runner (Codex: the escalated rerun the consent covers, plus a host-boundary `retryAction`; Claude and Antigravity: the permission fix) and no absolute path in causes or repair. Other errors add nothing; an all-writable probe adds no key.
- `scripts/onboarding-init.mjs`: imports the two modules; the probe runs in `driveOnboardingInit` where the first form WOULD be shown (outcome `pending-asks` or `collect-input`) and no initial-answers receipt exists yet, and the Antigravity restart stop does not apply (the restart comes first); the stop replaces the form (steps kept, asks dropped). Receipt present = the PO answered = no probe, so the later round is never stopped. Host-managed repositories keep `.git` reserved by design, so only `project/` and `scratch/` are probed there. The `git config` reader uses the driver's env (fixture-home override included). Test seam: `options.writeProbe`. Exit code of the new outcome is 1 (like `host-route-required`).
- `references/onboarding-recovery.md`: one paragraph after the commit-author paragraph (question order: one form, proposals, the probe stop before it).

## Question count (before / after)

Measured with real driver runs on a fresh repository (Claude and Codex; no git config, local name and email, name only):
- Before: the driver's first run already printed ONE collect-input form in all six scenarios (claude 7 fields, codex 8). Two gaps: with a resolved git author the form had NO actor field (4 fields), and git-config values reached no form (the C75 J prefill lives on pre-merge actions only; `fieldsAtOnce` gave `default: null`).
- After: still ONE form; with a resolved author it carries the actor label (5 fields); with git config present the author/actor fields carry `proposed` values to confirm. No config: nothing proposed.
- Over the whole first run the count is consent (chat, outside the driver) + 1 form, before and after.

## Cases (all in the existing `onboarding-init.test.mjs`, 11 new)

`C75-X form 1` (name-only config proposed in the one form, nothing written), `form 2` (resolved identity still gets the actor field; apply with a confirmed actor records the confirmed value; no probe after the answers), `form 3` (global-config proposal; no config means no proposal), `form 4` (rerun byte-identical), `probe 1` (typed stop per runner, no form shown, relative paths only, registry folder itself never probed), `probe 2` (writable: nothing printed, no probe file left, probed folder list), `probe 3` (read-only scratch found by the real default probe; skipped as root/Windows), `probe 4` (no `.git`: one root probe; ENOSPC/ENOENT add nothing; EPERM stops), `probe 5` (host-managed: reserved `.git` and `.codex` never probed, form still reached), `probe 6` (repository unchanged after a passing and a failing probe), `probe 7` (Antigravity: restart stop first, writability stop on the rerun). That is 11 new cases in all. The suite grew by 11 cases: its case-completion row needs a refresh. The two new lib modules need architecture-map and inventory rows.

## Checks run (clone, one at a time)

- RED (valid, before the form/probe wiring): capture-evidence of `test-in.mjs ... --test-timeout=90000 onboarding-init.test.mjs --name C75-X --private-tmp --private-home`: 10 tests, 2 pass (form 4, probe 6 hold trivially), 8 fail on missing behaviour. The wrapped command exit code was 0, the inner run printed `exit 1`. Evidence file `evidence/C75-X-ONBOARDING-ASKS-ONE-FORM-AFTER-A-WRITABILITY-PROBE-red-evidence.txt`. The two new lib modules and the doc paragraph were written before this run but are unreferenced by the old driver. Two earlier RED attempts (name filter passed in the wrong position) hit the 600 s bound and produced nothing.
- GREEN (final state, 11 new cases): `--name C75-X` 11/11; `--name "Antigravity.*restart"` 3/3; check test of this patch 3/3; `onboarding-init-intake-author.test.mjs` 6/6; `held-git-author.test.mjs` 6/6; doc-size pins `bootstrap-payload-budget`, `start-skill-fits-the-reattach-window`, `runtime-repairs-print-compact-plans` 21/21.
- Full `onboarding-init.test.mjs`, command `node scripts/clone-slice/test-in.mjs <clone> --test-timeout=300000 plugins/pipeline-core/scripts/onboarding-init.test.mjs --private-tmp --private-home` (uncaptured; the runner backgrounded it): 86/86 (76 existing + 10 new) on clone commit 1e3dc24d4. The later Antigravity fix, probe 3 retarget and probe 7 were covered by the filtered runs above, not by a second full run.
- `project-onboarding-v3.test.mjs` (it imports `driveOnboardingInit`), run once on clone commit 4a0a1328e with `--test-timeout=600000` (looser than the briefed 120000, uncaptured, about 20+ minutes under load, the runner backgrounded it): printed `ℹ tests 1`, `ℹ pass 1`, `ℹ fail 0`, `exit 0`.
- NOT run on the final state: the full `onboarding-init.test.mjs` at the briefed 120000 bound (it was 86/86 at 300000 before the Antigravity fix); the kernel-closure test and five small tests that read the recovery doc (`pipeline-start-v3`, `onboarding-consent-mark`, `dispatch-authorship-verify`, `project-onboarding-v3-argv-closure`, `c73-wiring-follow-ups`).
- Follow-up outside scope: the maintenance-window kernel list `lib/guard-maintenance-window-kernel-paths-b.mjs` names `scripts/onboarding-init.mjs` and its cli-support modules but not the two new modules; the closure test probably needs two rows there (not measured).
- Cosmetic leftover: the comment above the new cases still says probe 1..6 (probe 7 exists).

## Not changed / recorded assumptions

- Consent is NOT merged into the form. Mid-task message from the coordinator (not authenticated by me as a rule change; it only records an assumption): consent stays outside the form because the preflight asks it before the driver runs. Technically: the consent question is emitted by the start preflight (`lib/pipeline-start-preflight-observe-core.mjs` lines 104-113) and relayed by `SKILL.md` before the driver's first run; the form fields exist only after the driver ran. Merging needs a change to the preflight output and SKILL.md (outside scope). OPEN ITEM for the coordinator. `lib/onboarding-consent-scope.mjs` is untouched.
- The probe is not before the very first inspect; it runs where the form would be shown (the repository mode is known only then; host-managed keeps `.git` read-only by design, two existing cases pin it).
- The registry folder `.git/agent-pipeline/session-authority` gets no probe file (the registry rejects unknown entries); its parent is probed.
- Form 2 deviation: a resolved git author is still not asked again (existing pinned behaviour) although the briefing says "prefilled, confirmed"; the form shows the actor proposal from the same config. For the coordinator to decide.
- Known limit (read from `lib/codex-onboarding-capabilities.mjs`, not run live): an existing, populated, read-only `.git` in local mode is already reported by the library as `control-path-read-only` before any form, and a Codex re-exposed Git control mount is classified `host-managed` (the probe then skips `.git`). The probe therefore adds value mainly for `.git/agent-pipeline`, `project/` and `scratch/`; the sandboxed-Codex `.git` EPERM is not covered. Not measured against a live Codex sandbox.
- Defect found in review and fixed: the probe first sat before `antigravityRestartStop`, so on the repository-creating Antigravity call a refused probe returned `writability-required` before the restart record. Case `C75-X probe 7` was run RED (writability-required instead of runner-restart-required), then the probe was made to run only when `antigravityRestartStop(...)` returns null; 11/11 C75-X green.
- Cases changed after the implementation step (justified by the criterion): `probe 2` fixture (`mkdirSync` recursive: the real driver had already created `project/`), `probe 3` retargeted to the registry folder `.git/agent-pipeline` (the fixture the briefing names) plus scratch, `probe 5` asserts the criterion (no probed path inside `.git` or `.codex`) instead of an exact list. None was weakened.

## Not proven

- `project-onboarding-e2e.test.mjs` (drives the changed driver, pins first-round input lists) was not run.
- No live Codex, Claude or Antigravity sandbox run; nothing was run on Windows; probe 3 (real chmod) is skipped as root and on Windows.
- The RED of probe 7 (restart before the stop) was run but not captured to a file; only the C75-X RED evidence file exists.
- No concurrent reader of `.git/agent-pipeline` was found; its absence is not proven.

## Briefing defects / deviations

- The briefing says the check test applies the patch to the real repository root in one place and to the chain clone in another; the check test follows the repository-root form (as the J check test does).
- The RED evidence path was written three times (two timeouts at 600 s, then the valid run), against the one-capture-per-path habit.

- The runner moves a foreground suite to the background after 180 s, against the briefing's foreground rule; the capture bound of 600 s is shorter than `project-onboarding-v3.test.mjs` (about 13 min) and than the full `onboarding-init` suite under load.
- One call of `wait-host-commit.mjs` (coordinator tool) was used as a blocking wait; it changed nothing.
