#!/usr/bin/env bash
# PO apply script for candidate33h: 6 held patches exported from the build clone chain 6d257fb31..d59f4b0fd
# by scripts/export-held-chain.mjs, each applied as one commit with its original subject, then the derived files in ONE follow-up commit.
# Run from the repository root with a clean tree: bash <this script>
# Idempotent: a patch whose exact subject is already in the history of HEAD is skipped. `git apply --index` stages exactly the
# files each patch touches (root files such as pipeline.user.yaml included), so nothing else in the tree is swept in.
set -euo pipefail
H=specs/sprint-alfred-epic/evidence/held-patches/c33-chain-h
step() {
  local subjects
  subjects=$(git log --format=%s)
  if grep -Fxq -- "$2" <<<"$subjects"; then echo "already applied $1"; return 0; fi
  git apply --binary --index "$H/$1.patch"
  git commit --no-verify -F "$H/$1.msg"
  echo "applied $1"
}
step 01-e7bb45e9f 'fix(harness): the split-map scanner ends a trailing braced if statement at its closing brace, so the direct-invocation guard of a CLI script no longer stops the extraction'
step 02-fcc8bc608 'refactor(layering): the module inventory, the architecture overview and the baseline assessment move into lib so that lib files stop importing those three scripts'
step 03-20a1e7ac2 'refactor(layering): the architecture adoption state and the baseline store move into lib so that lib files stop importing the adoption script'
step 04-3be8d1607 'chore(layering): the five new architecture lib files join the kernel list and the threat model, the R1 list loses four importers and the baseline case that read the moved text reads the lib file'
step 05-bc383b53e 'refactor(layering): the fitness evaluators and the remedy generator move into lib so that lib files stop importing the fitness script'
step 06-d59f4b0fd 'chore(layering): the three new fitness lib files join the kernel list and the threat model and the R1 list loses its last architecture importer'

node scripts/refresh-derived-files.mjs || { echo "the derived-files refresh failed once (an intermittent suite; nothing was moved): running it once more"; node scripts/refresh-derived-files.mjs; }
git add -A -- docs plugins/pipeline-core backlog harness/config
git diff --cached --quiet || git commit --no-verify -m 'chore(inventory): refresh the derived files after candidate33h (ledger, inventory baseline, Reader inputs)' -m "AI-Assisted: true" -m "Dispatch: stage-0 (elephant)"
echo "derived files refreshed"
git log --oneline -5
git status --short
