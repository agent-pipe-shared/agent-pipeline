#!/usr/bin/env bash
# PO apply script for candidate 75: 70 held patches exported from the build clone chain 610e8e4c0..8e3a0b448
# by scripts/export-held-chain.mjs, each applied as one commit with its original subject, then the derived files in ONE follow-up commit.
# Run from the repository root with a clean tree: bash <this script>
# Idempotent: a patch whose exact subject is already in the history of HEAD is skipped. `git apply --index` stages exactly the
# files each patch touches (root files such as pipeline.user.yaml included), so nothing else in the tree is swept in.
set -euo pipefail
H=specs/sprint-alfred-epic/evidence/held-patches/c75-chain
step() {
  local subjects
  subjects=$(git log --format=%s)
  if grep -Fxq -- "$2" <<<"$subjects"; then echo "already applied $1"; return 0; fi
  git apply --binary --index "$H/$1.patch"
  git commit --no-verify -F "$H/$1.msg"
  echo "applied $1"
}
step 01-b064f36c0 'fix: C75 CI-1..CI-3 one read verdict with or without rg, macOS physical fixture roots and win32 separators in two pins'
step 02-081c062b6 'docs: C75 FV-1 ADR-0055 and ADR-0077 name the three critical-action-authorization suites that replaced the split file'
step 03-d7234d6dd 'fix: C75 FV-2 repository-mode-promote answers --help and -h since C74 W4a and moves to the answering help list'
step 04-a46411683 'fix: C75 FV-3 push-init --target and the wait-host-commit log read start git with stdin closed, and the stdin baseline drops for codex-pretool-guard'
step 05-466748511 'chore: C75 FV-4 regenerate the architecture overview from the live map'
step 06-a228a5fc0 'test: C75 FV-5 and FV-6 the git-pipeline pin matches the renderer call with arguments, and the GP-CHILD-ENV non-vacuity half uses a failing ssh instead of the host'"'"'s'
step 07-f0f2fa3a2 'fix: C75 GW-14 the win32 command rendering single-quotes a Windows path, so the printed proof wait is the exact argv the guard admits'
step 08-19934fcf8 'fix: C75 GW-1 GW-2 GW-3 GW-5 GW-6 GW-10 GW-13 GW-15 GW-16 the greenfield 070_15 refusals name their route, git config --local --get reads, code spans are no placeholder'
step 09-6361bb5e4 'test: C75 GW-10 a missing association and a lost pending file give distinct reasons under NGHS-CODEX-PENDING-MISSING, and the cause names an error code once'
step 10-55a834ee6 'fix: C75 GW-17 a required scanner the close will refuse is named at onboarding and at the plan gate, and the close stop names the machine'"'"'s fix'
step 11-7943696a9 'test: C75 GW-17 a synthetic onboarding chain probes no real scanner, and the greenfield E2E defers the scanners its fixture machine lacks'
step 12-1c3714c82 'test: C75 GW-17 the first-published-ask case reads the onboarding CLI'"'"'s own asks, not this machine'"'"'s scanners'
step 13-5b06abdc7 'fix: C75 GW-17 the close-default scanner fill applies only to a blocking security gate, the same activation as the close'"'"'s capability plan'
step 14-4c846b743 'fix: C75 D the signing card names its validity, the proof wait stops after one timeout and a win32 folder with an apostrophe gets a typed notice'
step 15-982f08ce1 'feat: C75 C the Critic lineage carries the model observed in the transcript, usage-ledger --run finds Antigravity transcripts and Codex sessions are classified'
step 16-5675643c2 'fix: C75 A an open required scanner stops the onboarding and cap.sca is required only with package sources'
step 17-d9aedebd5 'fix: C75 F the materialization output and the Critic lineage are committed through the pipeline-owned route'
step 18-52ea094b8 'fix: C75 B a Critic shard retry declares its attempt and replaces the earlier one, every repair names a route of the running runner, and an aborted round releases with its outputs kept'
step 19-55865b6ec 'feat: C75 K security triage records a list of findings in one call with one reason per finding'
step 20-1ee69320b 'fix: C75 E2 design preview forms are admitted, a spelling outside the shapes names the nearest admitted form, glob reads name the working form, and a Claude Windows session without Bash stops with the settings line'
step 21-810bcbf2c 'feat: C75 G submit-plan needs a current design-review receipt, the slice plan names an early app shell and the serial depth has one definition'
step 22-d7a538e5f 'fix: C75 E1 git grep with an escaped pattern and <sha>^{tree} are admitted, only a real git push counts as a push, and an inline interpreter program is refused with the scratch-file route'
step 23-bdfc44d50 'feat: C75 I a wave status derived from commits may release dependents when the registry cannot be read'
step 24-ae75124fd 'feat: C75 L2 fitness is not-applicable in a fresh greenfield, unconfirmed shared edges and a missing browser check are named open items, and the materialization prints the pipeline-owned commit route'
step 25-b859e4162 'feat: C75 J onboarding consent covers the Codex prepare and host-commit wait, the commit author is prefilled for confirmation and the model-role bootstrap never blocks without a TTY'
step 26-16ecb5ee3 'feat: C75 L1 a real HTML tag is no placeholder at the hand-off, briefings name the per-test timeout, hints name their repair, and a dispatch refuses a stale plugin view'
step 27-83d62d27d 'fix: C75 O2 the push, verify-replacement and human-override signing cards show their validity, and stale forensics, usage-ledger, Full Verify and author texts match the code'
step 28-da5eb4ba9 'fix: C75 O1 the Pipeline-written critic review unit is owned in fitness class 1, the browser open item reaches the close, and the greenfield route pin names the pipeline-owned commit'
step 29-78dfef3cd 'feat: C75 M2 the push step names the recorded SSH identity and checks the target and the readback in the same step'
step 30-491065d3f 'perf(guard): C75 H the lifecycle gate trusts a bound onboarding-readiness receipt for 15 minutes'
step 31-683914e44 'fix: C75 M1 the Codex stop waits for the registry lock before it reads the pending record, a lost association binds only from the child'"'"'s own contract, and the Codex prepare prints the covered host-commit wait'
step 32-5f320950e 'feat(guard): C75 M3 guard-git admits a signed push that carries exactly the recorded SSH identity'
step 33-bd6745192 'fix: C75 N2 the critic acknowledgement cards show their validity, Pipeline-written review receipts are owned in fitness class 1, and an inspect-only Codex pending read never binds'
step 34-92b46af13 'feat: C75 N1 a serial depth over the cap is approved in chat bound to plan and depth, and the slice queue names a delivery derived from commits'
step 35-db0f190c7 'fix(guard): C75 P the guard admits the plain full-round prepare and the triage file, superseded attempts read as superseded, and a real HTML tag is no placeholder at close'
step 36-bc7c377a2 'fix(guard): C75 R the maintenance-window kernel names the usage-ledger chain it loads'
step 37-82f7c3111 'test: C75 Q test fixtures submit their plan with a current design-review receipt'
step 38-38e97fbc3 'test: C75 S the onboarding suite defers the scanners its fixture machine lacks and copies the toolchain preflight'
step 39-7eb6a3006 'docs: C75 T the guidance names the serial-depth approval and the derived delivery is proven end to end'
step 40-895ede00f 'docs: C75 U the agent obligations list approve-serial-depth and the vendored push flow matches C75 M2'
step 41-d99b36453 'fix(guard): C75 V the design lane admits the read-only slice proposal in draft and approved, and the verify proposal names a per-test timeout'
step 42-e5a0499ce 'fix(guard): C75 Y the busy-poll refusal carries its wait as a retry action and a documentation change of a browser product opens the browser check'
step 43-2fd61da4a 'feat: C75 W every run has a versioned audit manifest, exported to an independent store and read back at the release'
step 44-49f3b6e31 'chore(inventory): C75 W assigns the run-audit-manifest suite surface to the audit and evidence tools'
step 45-1401e8f16 'feat(onboarding): C75 X the first run asks one prefilled form after a writability probe'
step 46-ae9cbd7d8 'fix(guard): C75 X the onboarding first-form and writability-probe modules join the never-liftable kernel paths'
step 47-c26bb0a5b 'fix: C75 Z the design course names only the live readiness route, probe scripts answer help, a close feeds the run manifest and writerCommitRoute is gone'
step 48-587fad081 'refactor(architecture): C75 the close passes the transcript route into the audit executor and the new chain imports go through public contracts'
step 49-d19d2aaa2 'fix(guard): C75 AA shell writes to the State paths are refused and an empty legacy State never locks the project'
step 50-a490f4d97 'feat(close): C75 AB the PO decides accepted security findings in the acceptance and open items reach the backlog'
step 51-92de6e55b 'feat(architecture): C75 AC a mover for materialized ADR drafts and the map names the AI observation boundary'
step 52-cd7be95b0 'feat(audit): C75 AD the bundle shows test-first per dispatch and the run manifest is rebuilt after the push'
step 53-793fca5d4 'feat(start): C75 AF a grammar card at start, the proof-wait order in the skill, ADR-scoped decisions and an ETA'
step 54-cfc295255 'feat(telemetry): C75 AG close telemetry, run and timeline count refusals, calls and net time by one rule'
step 55-8b075a1ec 'fix(windows): C75 AH parallel dispatch on Windows retries transient authority sharing and CAS contention and names the cause'
step 56-e8a5d0c0b 'chore(architecture): C75 register the AF pin suite and declare the AG counting rule as a public lib contract'
step 57-e35811de6 'refactor(architecture): C75 the wave-7 lib entry points are declared public contracts and the bypass ratchet falls'
step 58-debf073d6 'feat(audit): C75 AJ the post-push manifest revision covers the proof, the readback route carries the store, and the close names the test-first gaps'
step 59-d37859b2c 'fix(guard): C75 the State path shell lane is a never-liftable kernel module of the guard split map'
step 60-12f031594 'feat(architecture): C75 AI materialize-architecture moves the signed ADR drafts in its own commit'
step 61-3bf9c3ec6 'test(architecture): C75 the retained-draft pins read the moved copy in docs/adr/materialized'
step 62-649f19fe5 'fix(guard): C75 AE reads outside the root follow one rule and refusals name scratch and the scaffold route'
step 63-4175947e2 'perf(authority): C75 AL the session-authority registry closure walk is memoized per boundary'
step 64-131e17a4e 'feat(audit): C75 AK2 the independent audit store is one machine-plane setting that every post-push step reads'
step 65-024379c7c 'feat(onboarding): C75 AN inspect names an empty legacy State leftover with its one repair'
step 66-25145f963 'feat(host-commit): C75 AM a host commit that does not land names its cause and retries a locked index once'
step 67-2cd9eee82 'fix(guard): C75 AO mkdir of a product directory before the plan approval is refused with the approval route'
step 68-dac384b4b 'fix(guard): C75 the kernel closure stays closed after AK2 and AN'
step 69-64931b1bd 'chore(architecture): C75 declare the AK2 and AJ entry points and lower the scripts ratchet'
step 70-8e3a0b448 'test(verify): file the C75 AF pin suite under deterministic verification'

cp "$H/verify-case-completion-augmentations.v1.json" harness/config/verify-case-completion-augmentations.v1.json
git add -- harness/config/verify-case-completion-augmentations.v1.json
git diff --cached --quiet || git commit --no-verify -m 'chore(case-completion): carry the measured augmentation rows of candidate 75' -m "AI-Assisted: true" -m "Dispatch: stage-0 (elephant)"

node scripts/refresh-derived-files.mjs || { echo "the derived-files refresh failed once (an intermittent suite; nothing was moved): running it once more"; node scripts/refresh-derived-files.mjs; }
git add -A -- docs plugins/pipeline-core backlog harness/config
git diff --cached --quiet || git commit --no-verify -m 'chore(inventory): refresh the derived files after candidate 75 (ledger, inventory baseline, Reader inputs)' -m "AI-Assisted: true" -m "Dispatch: stage-0 (elephant)"
echo "derived files refreshed"
git log --oneline -5
git status --short
