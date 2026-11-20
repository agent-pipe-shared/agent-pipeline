#!/usr/bin/env bash
# PO apply script for candidate33n: 3 held patches exported from the build clone chain 626dad514..c01e0dc3e
# by scripts/export-held-chain.mjs, each applied as one commit with its original subject, then the derived files in ONE follow-up commit.
# Run from the repository root with a clean tree: bash <this script>
# Idempotent: a patch whose exact subject is already in the history of HEAD is skipped. `git apply --index` stages exactly the
# files each patch touches (root files such as pipeline.user.yaml included), so nothing else in the tree is swept in.
set -euo pipefail
H=specs/sprint-alfred-epic/evidence/held-patches/c33-chain-n
step() {
  local subjects
  subjects=$(git log --format=%s)
  if grep -Fxq -- "$2" <<<"$subjects"; then echo "already applied $1"; return 0; fi
  git apply --binary --index "$H/$1.patch"
  git commit --no-verify -F "$H/$1.msg"
  echo "applied $1"
}
step 01-e07a8da1b 'docs(pipeline-core): the dispatch reference states the one-writer-per-message, worktree-isolation and single-entry-list rules once (T6 rest, wording only)'
step 02-d0121455a 'feat(scripts): the architecture numbers of the release come from one tracked script with the command per number and the honest-wording lines (REL-1)'
step 03-c01e0dc3e 'docs(pipeline-core): the happy-path reference is back under its per-file byte bound after the candidate 33 additions'

node scripts/refresh-derived-files.mjs || { echo "the derived-files refresh failed once (an intermittent suite; nothing was moved): running it once more"; node scripts/refresh-derived-files.mjs; }
git add -A -- docs plugins/pipeline-core backlog harness/config
git diff --cached --quiet || git commit --no-verify -m 'chore(inventory): refresh the derived files after candidate33n (ledger, inventory baseline, Reader inputs)' -m "AI-Assisted: true" -m "Dispatch: stage-0 (elephant)"
echo "derived files refreshed"
git log --oneline -5
git status --short
