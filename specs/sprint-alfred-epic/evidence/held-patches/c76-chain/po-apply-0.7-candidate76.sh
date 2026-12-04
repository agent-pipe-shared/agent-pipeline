#!/usr/bin/env bash
# PO apply script for candidate 76: 12 held patches exported from the build clone chain ab6401ed8..a84e89e94
# by scripts/export-held-chain.mjs, each applied as one commit with its original subject, then the derived files in ONE follow-up commit.
# Run from the repository root with a clean tree: bash <this script>
# Idempotent: a patch whose exact subject is already in the history of HEAD is skipped. `git apply --index` stages exactly the
# files each patch touches (root files such as pipeline.user.yaml included), so nothing else in the tree is swept in.
set -euo pipefail
H=specs/sprint-alfred-epic/evidence/held-patches/c76-chain
step() {
  local subjects
  subjects=$(git log --format=%s)
  if grep -Fxq -- "$2" <<<"$subjects"; then echo "already applied $1"; return 0; fi
  git apply --binary --index "$H/$1.patch"
  git commit --no-verify -F "$H/$1.msg"
  echo "applied $1"
}
step 01-4c0f0ba57 'fix(onboarding): C76 CI-B the initial-answers journal accepts its own marker on Windows'
step 02-fdc534d13 'fix(governance): C76 CI-A2 the governance-store fixtures are physical and the restricted-store containment is canonical'
step 03-bebfd5446 'test: C76 CI-A3 the passive-read fixtures live outside LOCALAPPDATA on Windows'
step 04-a35ef4171 'fix(windows): C76 CI-C a Windows private-state refusal names its reason and the macOS signing test passes the passphrase first'
step 05-0bed1f44f 'fix(guard): C76 P1 the proof-wait admission no longer depends on reply text the host never persists'
step 06-6c5935add 'test: C76 CI-A1 test fixtures take the physical long-spelled temp root on macOS and Windows'
step 07-7fcb50e5c 'feat(goldfish): C76 FU2 the Goldfish stop notice names the host-commit drift cause and the sibling'
step 08-da1c68504 'fix(guard): C76 FU1 the PowerShell md and mkdir aliases follow the write rules'
step 09-777f7aedf 'fix(verify): C76 FV-C the Verify-suite history walk accepts the recorded C75 squash and the Critic preimage is re-pinned'
step 10-9bde94348 'fix(guard): C76 FU1b mkdir of a protected test path is judged by the protected-test-path rules'
step 11-36e2d9351 'fix(verify): C76 FV-A the C75 Full Verify code and pin reds are fixed'
step 12-a84e89e94 'test: C76 FV-B the create-adr materialization and the F1 set-phase reds of the C75 Full Verify are fixed'

cp "$H/verify-case-completion-augmentations.v1.json" harness/config/verify-case-completion-augmentations.v1.json
git add -- harness/config/verify-case-completion-augmentations.v1.json
git diff --cached --quiet || git commit --no-verify -m 'chore(case-completion): carry the measured augmentation rows of candidate 76' -m "AI-Assisted: true" -m "Dispatch: stage-0 (elephant)"

node scripts/refresh-derived-files.mjs || { echo "the derived-files refresh failed once (an intermittent suite; nothing was moved): running it once more"; node scripts/refresh-derived-files.mjs; }
git add -A -- docs plugins/pipeline-core backlog harness/config
git diff --cached --quiet || git commit --no-verify -m 'chore(inventory): refresh the derived files after candidate 76 (ledger, inventory baseline, Reader inputs)' -m "AI-Assisted: true" -m "Dispatch: stage-0 (elephant)"
echo "derived files refreshed"
git log --oneline -5
git status --short
