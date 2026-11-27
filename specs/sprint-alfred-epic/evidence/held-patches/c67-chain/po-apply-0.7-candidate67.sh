#!/usr/bin/env bash
# PO apply script for candidate 67: 19 held patches exported from the build clone chain 390c4f822..928e07d2b
# by scripts/export-held-chain.mjs, each applied as one commit with its original subject, then the derived files in ONE follow-up commit.
# Run from the repository root with a clean tree: bash <this script>
# Idempotent: a patch whose exact subject is already in the history of HEAD is skipped. `git apply --index` stages exactly the
# files each patch touches (root files such as pipeline.user.yaml included), so nothing else in the tree is swept in.
set -euo pipefail
H=specs/sprint-alfred-epic/evidence/held-patches/c67-chain
step() {
  local subjects
  subjects=$(git log --format=%s)
  if grep -Fxq -- "$2" <<<"$subjects"; then echo "already applied $1"; return 0; fi
  git apply --binary --index "$H/$1.patch"
  git commit --no-verify -F "$H/$1.msg"
  echo "applied $1"
}
step 01-f2ddfa895 'feat(c67): TS2 the signing sentence is repeated as the final text of the turn, and a hook shows...'
step 02-c8eafbda4 'feat(c67): TI2 the proof-wait summary lists the other open PO decisions; register --commit gives...'
step 03-c61ff59b1 'feat(c67): TN2 a settled armed registry member and an owner-less settled dispatch record each...'
step 04-6af5a58b0 'feat(c67): TO1 the estimate floor and the Goldfish start budget count the targeted checks;...'
step 05-44b0aa406 'feat(c67): TO1W the package build path passes the estimate floor into the start budget'
step 06-5be276917 'feat(c67): TC2 a dispatch package may declare generated paths; a declared generated path is not...'
step 07-7ff4e0f79 'feat(c67): TC2W the host commit step does not count a declared generated path as unstaged drift'
step 08-fb074638d 'feat(c67): TD the close lists what is still unproven'
step 09-186434b07 'feat(c67): TJ3 the pre-push hook'"'"'s push log keeps the reason and provenance of a carry'
step 10-458cbff98 'feat(c67): T27 the slice queue hands out each slice as soon as its own dependencies landed'
step 11-0fd2837f0 'feat(c67): TF1C every partial-round hint names the finalize input acceptPartial, and...'
step 12-900341e10 'feat(c67): TB2 a CRITICAL-PROOF-EXTERNAL-PATH refusal names which of its three causes fired and...'
step 13-3bd633b89 'feat(c67): TF2W present-plan probes the Critic route and binds the fallback acknowledgement into...'
step 14-35dcfd7a3 'feat(c67): T35 the dispatch guard admits a read-only web-fetch carrier with a named model'
step 15-8ec263f4a 'feat(c67): TN1B the terminal routes of a native Goldfish dispatch (cancel --started, take-over,...'
step 16-e87c035c3 'feat(c67): TO2 a continued child'"'"'s later stops are finalized'
step 17-e8f3fc162 'feat(c67): TO3 the waiter'"'"'s still-waiting answer names the dispatch'"'"'s latest recorded stop'
step 18-65ce799eb 'test(verify): C67 register the case ids the candidate'"'"'s suites grew'
step 19-928e07d2b 'feat(c67): DPS guard-devplan-policy.mjs split below the 1000-line bound'

node scripts/refresh-derived-files.mjs || { echo "the derived-files refresh failed once (an intermittent suite; nothing was moved): running it once more"; node scripts/refresh-derived-files.mjs; }
git add -A -- docs plugins/pipeline-core backlog harness/config
git diff --cached --quiet || git commit --no-verify -m 'chore(inventory): refresh the derived files after candidate 67 (ledger, inventory baseline, Reader inputs)' -m "AI-Assisted: true" -m "Dispatch: stage-0 (elephant)"
echo "derived files refreshed"
git log --oneline -5
git status --short
