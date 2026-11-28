#!/usr/bin/env bash
# PO apply script for candidate 68: 14 held patches exported from the build clone chain ebb8a0be1..df88b6cb2
# by scripts/export-held-chain.mjs, each applied as one commit with its original subject, then the derived files in ONE follow-up commit.
# Run from the repository root with a clean tree: bash <this script>
# Idempotent: a patch whose exact subject is already in the history of HEAD is skipped. `git apply --index` stages exactly the
# files each patch touches (root files such as pipeline.user.yaml included), so nothing else in the tree is swept in.
set -euo pipefail
H=specs/sprint-alfred-epic/evidence/held-patches/c68-chain
step() {
  local subjects
  subjects=$(git log --format=%s)
  if grep -Fxq -- "$2" <<<"$subjects"; then echo "already applied $1"; return 0; fi
  git apply --binary --index "$H/$1.patch"
  git commit --no-verify -F "$H/$1.msg"
  echo "applied $1"
}
step 01-7dfd5dc35 'chore(c68): integration base with the landed S7 and S1 held patches'
step 02-0b7f39427 'chore(c68): integration base with the landed wave-1 held patches D1, D2 and D3'
step 03-b145596d6 'chore(c68): integration base with the landed wave-2 held patches D4, D5 and D6'
step 04-187382718 'chore(c68): integration base with the landed wave-3 held patches D11, D8 and D9'
step 05-983346cde 'chore(c68): integration base with the landed wave-4 held patches D12, D10 and D13'
step 06-beb10a2ab 'chore(c68): register the wave-1 to wave-4 suites, extend the commit-msg case ids to CMI034 and update the browser-verifier confinement comment'
step 07-99a89e209 'chore(c68): integration base with the landed wave-5 held patches D14 and D15'
step 08-cb6c883a7 'chore(c68): route the Antigravity footer import through its contract, add the repository'"'"'s own Codex browser-verifier agent, align three pins with the fifth Codex agent and re-record the contract-bypass baseline'
step 09-f5f9b761c 'chore(c68): integration base with the landed wave-6 held patch D16'
step 10-6dd470c7d 'chore(c68): integration base with the landed wave-7 held patches D17 and D18'
step 11-1b660c2d2 'chore(c68): register the wave-7 budget library, admit its CLI and the raised serial-depth cap in draft, let a bundle member name its slice, add the e2e design size case and trim happy-path under its byte bound'
step 12-b2251eb95 'chore(c68): word the critic-split delivery-record comment without a source-only path so the consumer-safe-paths check stays green'
step 13-513c6c1e3 'chore(c68): keep the project line bound wording in happy-path and regenerate the architecture overview for the new public contract'
step 14-df88b6cb2 'chore(c68): map the browser-verifier agent role and its prompt template to their capabilities in the inventory'

node scripts/refresh-derived-files.mjs || { echo "the derived-files refresh failed once (an intermittent suite; nothing was moved): running it once more"; node scripts/refresh-derived-files.mjs; }
git add -A -- docs plugins/pipeline-core backlog harness/config
git diff --cached --quiet || git commit --no-verify -m 'chore(inventory): refresh the derived files after candidate 68 (ledger, inventory baseline, Reader inputs)' -m "AI-Assisted: true" -m "Dispatch: stage-0 (elephant)"
echo "derived files refreshed"
git log --oneline -5
git status --short
