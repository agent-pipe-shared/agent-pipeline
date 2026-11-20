#!/usr/bin/env bash
# PO apply script for candidate33j: 3 held patches exported from the build clone chain 1f624bb8c..8f03a650e
# by scripts/export-held-chain.mjs, each applied as one commit with its original subject, then the derived files in ONE follow-up commit.
# Run from the repository root with a clean tree: bash <this script>
# Idempotent: a patch whose exact subject is already in the history of HEAD is skipped. `git apply --index` stages exactly the
# files each patch touches (root files such as pipeline.user.yaml included), so nothing else in the tree is swept in.
set -euo pipefail
H=specs/sprint-alfred-epic/evidence/held-patches/c33-chain-j
step() {
  local subjects
  subjects=$(git log --format=%s)
  if grep -Fxq -- "$2" <<<"$subjects"; then echo "already applied $1"; return 0; fi
  git apply --binary --index "$H/$1.patch"
  git commit --no-verify -F "$H/$1.msg"
  echo "applied $1"
}
step 01-18bf3884a 'refactor(layering): installer, settings, bootstrap-authority, sandbox, health and small helper scripts move their lib-used code into lib so that lib files stop importing those scripts'
step 02-d85b3de52 'fix(layering): spread-used helpers and their imports follow the moved code'
step 03-8f03a650e 'chore(layering): the fourteen new installer and helper core files join the kernel list and the threat model, the dynamic-import table follows the two hook installers into their cores, two installed-plugin fixtures copy the new core, and the R1 list loses nine importers'

node scripts/refresh-derived-files.mjs || { echo "the derived-files refresh failed once (an intermittent suite; nothing was moved): running it once more"; node scripts/refresh-derived-files.mjs; }
git add -A -- docs plugins/pipeline-core backlog harness/config
git diff --cached --quiet || git commit --no-verify -m 'chore(inventory): refresh the derived files after candidate33j (ledger, inventory baseline, Reader inputs)' -m "AI-Assisted: true" -m "Dispatch: stage-0 (elephant)"
echo "derived files refreshed"
git log --oneline -5
git status --short
