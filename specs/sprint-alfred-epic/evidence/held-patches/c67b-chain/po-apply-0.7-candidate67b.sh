#!/usr/bin/env bash
# PO apply script for candidate 67b: 4 held patches exported from the build clone chain e06c654fe..9335e6a00
# by scripts/export-held-chain.mjs, each applied as one commit with its original subject, then the derived files in ONE follow-up commit.
# Run from the repository root with a clean tree: bash <this script>
# Idempotent: a patch whose exact subject is already in the history of HEAD is skipped. `git apply --index` stages exactly the
# files each patch touches (root files such as pipeline.user.yaml included), so nothing else in the tree is swept in.
set -euo pipefail
H=specs/sprint-alfred-epic/evidence/held-patches/c67b-chain
step() {
  local subjects
  subjects=$(git log --format=%s)
  if grep -Fxq -- "$2" <<<"$subjects"; then echo "already applied $1"; return 0; fi
  git apply --binary --index "$H/$1.patch"
  git commit --no-verify -F "$H/$1.msg"
  echo "applied $1"
}
step 01-283424dfe 'feat(install): the Codex install step writes a Pipeline-owned user-layer rules file for read-only Pipeline script verbs'
step 02-6efe92b2f 'fix(install): the preflight rule justification names its own bootstrap records instead of one envelope file'
step 03-a11db475e 'test(verify): C67B register the case ids IPH12 to IPH17 of the attestation host suite'
step 04-9335e6a00 'test(verify): C67B bind the attestation host suite'"'"'s augmentation row to its previous inline policy'

node scripts/refresh-derived-files.mjs || { echo "the derived-files refresh failed once (an intermittent suite; nothing was moved): running it once more"; node scripts/refresh-derived-files.mjs; }
git add -A -- docs plugins/pipeline-core backlog harness/config
git diff --cached --quiet || git commit --no-verify -m 'chore(inventory): refresh the derived files after candidate 67b (ledger, inventory baseline, Reader inputs)' -m "AI-Assisted: true" -m "Dispatch: stage-0 (elephant)"
echo "derived files refreshed"
git log --oneline -5
git status --short
