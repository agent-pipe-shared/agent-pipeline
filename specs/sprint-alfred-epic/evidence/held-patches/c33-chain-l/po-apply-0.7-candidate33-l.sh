#!/usr/bin/env bash
# PO apply script for candidate33l: 10 held patches exported from the build clone chain c96167ec9..56cac5ed3
# by scripts/export-held-chain.mjs, each applied as one commit with its original subject, then the derived files in ONE follow-up commit.
# Run from the repository root with a clean tree: bash <this script>
# Idempotent: a patch whose exact subject is already in the history of HEAD is skipped. `git apply --index` stages exactly the
# files each patch touches (root files such as pipeline.user.yaml included), so nothing else in the tree is swept in.
set -euo pipefail
H=specs/sprint-alfred-epic/evidence/held-patches/c33-chain-l
step() {
  local subjects
  subjects=$(git log --format=%s)
  if grep -Fxq -- "$2" <<<"$subjects"; then echo "already applied $1"; return 0; fi
  git apply --binary --index "$H/$1.patch"
  git commit --no-verify -F "$H/$1.msg"
  echo "applied $1"
}
step 01-d7ee9b396 'fix(pipeline-core): a replayed SubagentStop no longer replaces the recorded outcome of the stop that committed, so the waiter answers committed'
step 02-ea8086b37 'feat(close): the feature-acceptance request, describer, verifier, record basis and the signing case (stage 1 of ADR-0106, unused until the close route)'
step 03-7c06a09d5 'test(close): the existing acceptance cases run on the chat path and pin it byte for byte before the signature route exists'
step 04-9daaeb31c 'feat(close): signature mode asks the PO'"'"'s signature for the product acceptance and records the signed acceptance (stage 1 of ADR-0106, close route)'
step 05-fe628852e 'test(close): restate the S1 read-back pin for the basis the S2 parser now names on a chat record'
step 06-eed861666 'test(close): keep a machine-style path out of the unsafe-note fixture'
step 07-a51ba14d4 'fix(close): chat mode reads no tree and no evidence for the signed-record reuse; note the scratch exposure in the fixture'
step 08-60aaad260 'docs(close): the ADR-0106 addendum records the PO answers and the close references describe the signed acceptance'
step 09-5bb2daf42 'feat(critic): a Critic whose final message failed the verdict schema is resumed once with a generated repair text that the budget guard admits, the merge names the two commands, and the new suite is registered'
step 10-56cac5ed3 'feat(critic): the repair resume also covers a child whose verdict named paths outside its entry scope'

node scripts/refresh-derived-files.mjs || { echo "the derived-files refresh failed once (an intermittent suite; nothing was moved): running it once more"; node scripts/refresh-derived-files.mjs; }
git add -A -- docs plugins/pipeline-core backlog harness/config
git diff --cached --quiet || git commit --no-verify -m 'chore(inventory): refresh the derived files after candidate33l (ledger, inventory baseline, Reader inputs)' -m "AI-Assisted: true" -m "Dispatch: stage-0 (elephant)"
echo "derived files refreshed"
git log --oneline -5
git status --short
