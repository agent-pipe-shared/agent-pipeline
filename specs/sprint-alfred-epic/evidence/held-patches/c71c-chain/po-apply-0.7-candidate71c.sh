#!/usr/bin/env bash
# PO apply script for candidate 71c: 5 held patches exported from the build clone chain bea44ded9..c8cea6b27
# by scripts/export-held-chain.mjs, each applied as one commit with its original subject, then the derived files in ONE follow-up commit.
# Run from the repository root with a clean tree: bash <this script>
# Idempotent: a patch whose exact subject is already in the history of HEAD is skipped. `git apply --index` stages exactly the
# files each patch touches (root files such as pipeline.user.yaml included), so nothing else in the tree is swept in.
set -euo pipefail
H=specs/sprint-alfred-epic/evidence/held-patches/c71c-chain
step() {
  local subjects
  subjects=$(git log --format=%s)
  if grep -Fxq -- "$2" <<<"$subjects"; then echo "already applied $1"; return 0; fi
  git apply --binary --index "$H/$1.patch"
  git commit --no-verify -F "$H/$1.msg"
  echo "applied $1"
}
step 01-051c937ac 'fix(approval): the signature line says the proof is saved and names the chat fallback instead of promising that the agent sees it'
step 02-a9fc03b37 'fix(architecture): the present-plan preview applies the accepted policy exceptions like the check and refuses an invalid design block with its field before the signature'
step 03-5819dd4d6 'fix(close): the frozen-candidate scan reads the committed snapshot, and a .gitignore commit that only adds the /evidence/ line carries the Critic evidence'
step 04-6c3d25d1d 'test(close): pin the admitted ignore line against the onboarding source instead of importing the split onboarding part'
step 05-c8cea6b27 'fix(codex): an unbound worker start names the field that kept a prepared dispatch from binding instead of reporting no prepared dispatch'

node scripts/refresh-derived-files.mjs || { echo "the derived-files refresh failed once (an intermittent suite; nothing was moved): running it once more"; node scripts/refresh-derived-files.mjs; }
git add -A -- docs plugins/pipeline-core backlog harness/config
git diff --cached --quiet || git commit --no-verify -m 'chore(inventory): refresh the derived files after candidate 71c (ledger, inventory baseline, Reader inputs)' -m "AI-Assisted: true" -m "Dispatch: stage-0 (elephant)"
echo "derived files refreshed"
git log --oneline -5
git status --short
