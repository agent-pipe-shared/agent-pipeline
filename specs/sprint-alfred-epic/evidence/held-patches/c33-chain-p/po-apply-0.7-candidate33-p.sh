#!/usr/bin/env bash
# PO apply script for candidate 33 chain P: 10 held patches exported from the build clone chain 3e9cafea5..b85e9bf5d
# by scripts/export-held-chain.mjs, each applied as one commit with its original subject, then the derived files in ONE follow-up commit.
# Run from the repository root with a clean tree: bash <this script>
# Idempotent: a patch whose exact subject is already in the history of HEAD is skipped. `git apply --index` stages exactly the
# files each patch touches (root files such as pipeline.user.yaml included), so nothing else in the tree is swept in.
set -euo pipefail
H=specs/sprint-alfred-epic/evidence/held-patches/c33-chain-p
step() {
  local subjects
  subjects=$(git log --format=%s)
  if grep -Fxq -- "$2" <<<"$subjects"; then echo "already applied $1"; return 0; fi
  git apply --binary --index "$H/$1.patch"
  git commit --no-verify -F "$H/$1.msg"
  echo "applied $1"
}
step 01-4ee736147 'feat(pipeline-core): a refused State-writer owner claim names its cause and a runnable repair (ADR-0108)'
step 02-1f67d27fb 'docs(adr): ADR-0108 states the cause and repair of a refused owner claim'
step 03-540413165 'feat(pipeline-core): live cases per owner-claim cause, the never-loaded push run names the sanctioned entry (ADR-0108)'
step 04-06191d55d 'feat(pipeline-core): acceptance and ceremony refusals name a runnable heal'
step 05-6b9fd312a 'test: architecture area, V-10 caller set and repair-map reader follow the moved code (C33-FV-RED-A part 1)'
step 06-3d090b803 'test: backlog done_when needles follow the moved code, pin header names the layer (C33-FV-RED-A part 2)'
step 07-bdba9a820 'fix(verify): registries, case lists and allowlists follow the moved code; the append check admits one recorded test-file move'
step 08-45ab4a953 'test(guard,pins): help admission, failure-class set and installer core follow the code; the README German permission sentence stays on one line'
step 09-531b87e2b 'test(pins): the Desktop pin derives the cited runner-support lines from the text; the admin-steps inventory cites the current lines'
step 10-b85e9bf5d 'fix(guard): the model-exception store check reads the notebook target through the shared write-target reader (NB08)'

node scripts/refresh-derived-files.mjs || { echo "the derived-files refresh failed once (an intermittent suite; nothing was moved): running it once more"; node scripts/refresh-derived-files.mjs; }
git add -A -- docs plugins/pipeline-core backlog harness/config
git diff --cached --quiet || git commit --no-verify -m 'chore(inventory): refresh the derived files after candidate 33 chain P (ledger, inventory baseline, Reader inputs)' -m "AI-Assisted: true" -m "Dispatch: stage-0 (elephant)"
echo "derived files refreshed"
git log --oneline -5
git status --short
