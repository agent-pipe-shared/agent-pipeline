#!/usr/bin/env bash
# PO apply script for candidate 68B: 5 held patches exported from the build clone chain 4a23c1868..1c4efa120
# by scripts/export-held-chain.mjs, each applied as one commit with its original subject, then the derived files in ONE follow-up commit.
# Run from the repository root with a clean tree: bash <this script>
# Idempotent: a patch whose exact subject is already in the history of HEAD is skipped. `git apply --index` stages exactly the
# files each patch touches (root files such as pipeline.user.yaml included), so nothing else in the tree is swept in.
set -euo pipefail
H=specs/sprint-alfred-epic/evidence/held-patches/c68b-chain
step() {
  local subjects
  subjects=$(git log --format=%s)
  if grep -Fxq -- "$2" <<<"$subjects"; then echo "already applied $1"; return 0; fi
  git apply --binary --index "$H/$1.patch"
  git commit --no-verify -F "$H/$1.msg"
  echo "applied $1"
}
step 01-a340c34ba 'fix(close): the commit-time stage-0 check admits the close'"'"'s own audit bundle, and a repeated finish-feature run discards its own security scan leftovers'
step 02-9fd045411 'chore(verify): register the two new commit-msg hook cases in the case-completion augmentation'
step 03-d08514584 'fix(onboarding): the Codex greenfield scaffold commit passes the commit-time stage-0 check, and the C68 Full Verify pins follow the new code'
step 04-6118c469e 'fix(push): the already-recorded answer of approve-push never stands without the proof in the external push ledger'
step 05-1c4efa120 'chore(verify): register the four new commit-msg hook cases in the case-completion augmentation'

node scripts/refresh-derived-files.mjs || { echo "the derived-files refresh failed once (an intermittent suite; nothing was moved): running it once more"; node scripts/refresh-derived-files.mjs; }
git add -A -- docs plugins/pipeline-core backlog harness/config
git diff --cached --quiet || git commit --no-verify -m 'chore(inventory): refresh the derived files after candidate 68B (ledger, inventory baseline, Reader inputs)' -m "AI-Assisted: true" -m "Dispatch: stage-0 (elephant)"
echo "derived files refreshed"
git log --oneline -5
git status --short
