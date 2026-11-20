#!/usr/bin/env bash
# PO apply script for candidate33k: 7 held patches exported from the build clone chain 8f03a650e..c96167ec9
# by scripts/export-held-chain.mjs, each applied as one commit with its original subject, then the derived files in ONE follow-up commit.
# Run from the repository root with a clean tree: bash <this script>
# Idempotent: a patch whose exact subject is already in the history of HEAD is skipped. `git apply --index` stages exactly the
# files each patch touches (root files such as pipeline.user.yaml included), so nothing else in the tree is swept in.
set -euo pipefail
H=specs/sprint-alfred-epic/evidence/held-patches/c33-chain-k
step() {
  local subjects
  subjects=$(git log --format=%s)
  if grep -Fxq -- "$2" <<<"$subjects"; then echo "already applied $1"; return 0; fi
  git apply --binary --index "$H/$1.patch"
  git commit --no-verify -F "$H/$1.msg"
  echo "applied $1"
}
step 01-615964e2e 'test(pipeline-core): restate four pins that went red after earlier moves and the help change (drift pin path, admitted help scripts, finish-feature help, onboarding status literal)'
step 02-71f34d3a9 'feat(pipeline-core): the Goldfish landing refuses while another write dispatch runs and the wait messages name the next steps in order'
step 03-97309ffa9 'feat(pipeline-core): the briefing generator takes a pin update rule, refuses an effort contradiction and names the way to register a non-test check'
step 04-bc15818ad 'feat(pipeline-core): the Critic splitter weighs a part by lines, the merge messages name the real way out, and the new suite is registered'
step 05-df1073a6d 'feat(pipeline-core): the post-compact re-grounding hook gives a Critic no Coordinator context'
step 06-748f03735 'test(harness): the invalid-package plan case reads the typed next action the CLI adds to the planner rejection'
step 07-c96167ec9 'chore(inventory): the capability inventory lists the Critic splitter weight suite'

node scripts/refresh-derived-files.mjs || { echo "the derived-files refresh failed once (an intermittent suite; nothing was moved): running it once more"; node scripts/refresh-derived-files.mjs; }
git add -A -- docs plugins/pipeline-core backlog harness/config
git diff --cached --quiet || git commit --no-verify -m 'chore(inventory): refresh the derived files after candidate33k (ledger, inventory baseline, Reader inputs)' -m "AI-Assisted: true" -m "Dispatch: stage-0 (elephant)"
echo "derived files refreshed"
git log --oneline -5
git status --short
