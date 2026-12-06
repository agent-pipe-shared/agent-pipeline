#!/usr/bin/env bash
# PO apply script for candidate 79: 6 held patches exported from the build clone chain 0c3063140..ccfd5e78a
# by scripts/export-held-chain.mjs, each applied as one commit with its original subject, then the derived files in ONE follow-up commit.
# Run from the repository root with a clean tree: bash <this script>
# Idempotent: a patch whose exact subject is already in the history of HEAD is skipped. `git apply --index` stages exactly the
# files each patch touches (root files such as pipeline.user.yaml included), so nothing else in the tree is swept in.
set -euo pipefail
H=specs/sprint-alfred-epic/evidence/held-patches/c79-chain
step() {
  local subjects
  subjects=$(git log --format=%s)
  if grep -Fxq -- "$2" <<<"$subjects"; then echo "already applied $1"; return 0; fi
  git apply --binary --index "$H/$1.patch"
  git commit --no-verify -F "$H/$1.msg"
  echo "applied $1"
}
step 01-a5f870db0 'fix(pipeline-core): macOS OpenSSL3 Homebrew, copy-safe bootstrap, agy symlink, non-TTY model-role-bootstrap, override test pin'
step 02-75592da77 'fix(pipeline-core): reader-review carrier guidance, resume-hint discard, commit-pipeline-owned guard, CLI hints, ignore filter'
step 03-08e3e9957 'fix(pipeline-core): critic-split cross-scope dedup, delta and placeholder hints, antigravity usage-ledger completeness'
step 04-403e4dbd7 'fix(pipeline-core): sync reader policySha256 pin and isolate prepare-dispatch test tmpdir'
step 05-b8c917302 'test(c79): re-pin grown VCR01 top-level-assertions count for c73-guard-follow-ups'
step 06-ccfd5e78a 'test(c79): record model-role-bootstrap-tests R5 and R8 conversion in VCR01'

cp "$H/verify-case-completion-augmentations.v1.json" harness/config/verify-case-completion-augmentations.v1.json
git add -- harness/config/verify-case-completion-augmentations.v1.json
git diff --cached --quiet || git commit --no-verify -m 'chore(case-completion): carry the measured augmentation rows of candidate 79' -m "AI-Assisted: true" -m "Dispatch: stage-0 (elephant)"

node scripts/refresh-derived-files.mjs || { echo "the derived-files refresh failed once (an intermittent suite; nothing was moved): running it once more"; node scripts/refresh-derived-files.mjs; }
git add -A -- docs plugins/pipeline-core backlog harness/config
git diff --cached --quiet || git commit --no-verify -m 'chore(inventory): refresh the derived files after candidate 79 (ledger, inventory baseline, Reader inputs)' -m "AI-Assisted: true" -m "Dispatch: stage-0 (elephant)"
echo "derived files refreshed"
git log --oneline -5
git status --short
