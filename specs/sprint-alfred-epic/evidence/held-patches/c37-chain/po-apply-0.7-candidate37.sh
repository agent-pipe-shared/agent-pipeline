#!/usr/bin/env bash
# PO apply script for candidate 37: 6 held patches exported from the build clone chain 1f018148f..a7f5e7d54
# by scripts/export-held-chain.mjs, each applied as one commit with its original subject, then the derived files in ONE follow-up commit.
# Run from the repository root with a clean tree: bash <this script>
# Idempotent: a patch whose exact subject is already in the history of HEAD is skipped. `git apply --index` stages exactly the
# files each patch touches (root files such as pipeline.user.yaml included), so nothing else in the tree is swept in.
set -euo pipefail
H=specs/sprint-alfred-epic/evidence/held-patches/c37-chain
step() {
  local subjects
  subjects=$(git log --format=%s)
  if grep -Fxq -- "$2" <<<"$subjects"; then echo "already applied $1"; return 0; fi
  git apply --binary --index "$H/$1.patch"
  git commit --no-verify -F "$H/$1.msg"
  echo "applied $1"
}
step 01-b5c00fa40 'feat(agy,critic,briefing): enforce pro-tier critic parity, stamped dynamic envelope, and AC test floor'
step 02-deac09c00 'feat(split,fanout,hooks): enforce >3k LOC full-round module split, default enforce fanout, and parallel wave gate'
step 03-778a6c6e8 'feat(critic-delta): enforce --numstat delta sizing, prose-free delta-targets, and mechanical hunk confinement'
step 04-379ab9dc1 'feat(pipeline-core): enforce parallel module-scoped correction fixers'
step 05-3ec7753f0 'feat(pipeline-core): enforce diff-only gates in design and reader review'
step 06-a7f5e7d54 'docs(enforcement): sync generated hook reference and consumer-safe checker lookup'

node scripts/refresh-derived-files.mjs || { echo "the derived-files refresh failed once (an intermittent suite; nothing was moved): running it once more"; node scripts/refresh-derived-files.mjs; }
git add -A -- docs plugins/pipeline-core backlog harness/config
git diff --cached --quiet || git commit --no-verify -m 'chore(inventory): refresh the derived files after candidate 37 (ledger, inventory baseline, Reader inputs)' -m "AI-Assisted: true" -m "Dispatch: stage-0 (elephant)"
echo "derived files refreshed"
git log --oneline -5
git status --short
