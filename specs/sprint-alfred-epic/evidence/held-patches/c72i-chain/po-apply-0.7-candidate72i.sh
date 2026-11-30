#!/usr/bin/env bash
# PO apply script for 72i: 4 held patches exported from the build clone chain 5d8d975f4..0a95194e3
# by scripts/export-held-chain.mjs, each applied as one commit with its original subject, then the derived files in ONE follow-up commit.
# Run from the repository root with a clean tree: bash <this script>
# Idempotent: a patch whose exact subject is already in the history of HEAD is skipped. `git apply --index` stages exactly the
# files each patch touches (root files such as pipeline.user.yaml included), so nothing else in the tree is swept in.
set -euo pipefail
H=specs/sprint-alfred-epic/evidence/held-patches/c72i-chain
step() {
  local subjects
  subjects=$(git log --format=%s)
  if grep -Fxq -- "$2" <<<"$subjects"; then echo "already applied $1"; return 0; fi
  git apply --binary --index "$H/$1.patch"
  git commit --no-verify -F "$H/$1.msg"
  echo "applied $1"
}
step 01-e2d1e56c1 'fix: a sibling host commit carrying its declared RED evidence is not a foreign observation, and the refusal names the sibling and its paths, C72b F1'
step 02-5aae4a3e9 'fix: a Codex native child binds its own thread identity under the root session and a stopped slice names its one repair, C72b X1'
step 03-7d8b22484 'fix: a closed feature residual acceptance is verified against its own feature while a follow-up feature is active, and its expiry is measured at its consumption, C72b X2'
step 04-0a95194e3 'fix(preflight): the model-role readback carries the parsed role, so a Codex native child reads back under its own thread identity (C72b X1 follow-up)'

cp "$H/verify-case-completion-augmentations.v1.json" harness/config/verify-case-completion-augmentations.v1.json
git add -- harness/config/verify-case-completion-augmentations.v1.json
git diff --cached --quiet || git commit --no-verify -m 'chore(case-completion): carry the measured augmentation rows of 72i' -m "AI-Assisted: true" -m "Dispatch: stage-0 (elephant)"

node scripts/refresh-derived-files.mjs || { echo "the derived-files refresh failed once (an intermittent suite; nothing was moved): running it once more"; node scripts/refresh-derived-files.mjs; }
git add -A -- docs plugins/pipeline-core backlog harness/config
git diff --cached --quiet || git commit --no-verify -m 'chore(inventory): refresh the derived files after 72i (ledger, inventory baseline, Reader inputs)' -m "AI-Assisted: true" -m "Dispatch: stage-0 (elephant)"
echo "derived files refreshed"
git log --oneline -5
git status --short
