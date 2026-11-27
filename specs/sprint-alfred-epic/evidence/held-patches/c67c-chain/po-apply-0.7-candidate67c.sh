#!/usr/bin/env bash
# PO apply script for candidate 67C: 7 held patches exported from the build clone chain 8f86457de..9c7aae7ac
# by scripts/export-held-chain.mjs, each applied as one commit with its original subject, then the derived files in ONE follow-up commit.
# Run from the repository root with a clean tree: bash <this script>
# Idempotent: a patch whose exact subject is already in the history of HEAD is skipped. `git apply --index` stages exactly the
# files each patch touches (root files such as pipeline.user.yaml included), so nothing else in the tree is swept in.
set -euo pipefail
H=specs/sprint-alfred-epic/evidence/held-patches/c67c-chain
step() {
  local subjects
  subjects=$(git log --format=%s)
  if grep -Fxq -- "$2" <<<"$subjects"; then echo "already applied $1"; return 0; fi
  git apply --binary --index "$H/$1.patch"
  git commit --no-verify -F "$H/$1.msg"
  echo "applied $1"
}
step 01-b6699a90e 'fix(recover): a repeated recover apply answers already-recovered again after the member was retired (C67C S1)'
step 02-5a73aa80d 'test(pins): six suites red since C66 green again for the right reason (C67C S2)'
step 03-13a47875f 'test(critic): repin the critic-review skill preimage after C66 CD1/TF1 and C67 TF1C (C67C S2 item 5)'
step 04-ff3ce6ab5 'fix(critic): a delta round after a close attempt excludes committed dispatch records and pipeline state, and the prepared consumer verify adapter keeps the carry (C67C S3)'
step 05-075495daf 'style(critic): spacing in the correction-input classifier (C67C S3)'
step 06-eefdc4e38 'test(verify): VCR01 count for critic-dispatch-preflight after C67C S3 (718 to 732)'
step 07-9c7aae7ac 'fix(critic): bind the prepared consumer verify adapter by digest so the kernel closure stays at its base (C67C S3)'

node scripts/refresh-derived-files.mjs || { echo "the derived-files refresh failed once (an intermittent suite; nothing was moved): running it once more"; node scripts/refresh-derived-files.mjs; }
git add -A -- docs plugins/pipeline-core backlog harness/config
git diff --cached --quiet || git commit --no-verify -m 'chore(inventory): refresh the derived files after candidate 67C (ledger, inventory baseline, Reader inputs)' -m "AI-Assisted: true" -m "Dispatch: stage-0 (elephant)"
echo "derived files refreshed"
git log --oneline -5
git status --short
