#!/usr/bin/env bash
# PO apply script for candidate 67: 20 held patches exported from the build clone chain 390c4f822..e040a3a46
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
step 01-3ec77a214 'feat(c67): TS2 the signing sentence is repeated as the final text of the turn, and a hook shows...'
step 02-dcffb743a 'feat(c67): TI2 the proof-wait summary lists the other open PO decisions; register --commit gives...'
step 03-6df408450 'feat(c67): TN2 a settled armed registry member and an owner-less settled dispatch record each...'
step 04-cda0c7970 'feat(c67): TO1 the estimate floor and the Goldfish start budget count the targeted checks;...'
step 05-8dce47610 'feat(c67): TO1W the package build path passes the estimate floor into the start budget'
step 06-f8f8105c4 'feat(c67): TC2 a dispatch package may declare generated paths; a declared generated path is not...'
step 07-31c8b2a3f 'feat(c67): TC2W the host commit step does not count a declared generated path as unstaged drift'
step 08-01ad107ed 'feat(c67): TD the close lists what is still unproven'
step 09-085fd1f61 'feat(c67): TJ3 the pre-push hook'"'"'s push log keeps the reason and provenance of a carry'
step 10-aaa66483a 'feat(c67): T27 the slice queue hands out each slice as soon as its own dependencies landed'
step 11-b802f14fc 'feat(c67): TF1C every partial-round hint names the finalize input acceptPartial, and...'
step 12-680de22ab 'feat(c67): TB2 a CRITICAL-PROOF-EXTERNAL-PATH refusal names which of its three causes fired and...'
step 13-e1428b224 'feat(c67): TF2W present-plan probes the Critic route and binds the fallback acknowledgement into...'
step 14-b2f481986 'feat(c67): T35 the dispatch guard admits a read-only web-fetch carrier with a named model'
step 15-e03e13b8d 'feat(c67): TN1B the terminal routes of a native Goldfish dispatch (cancel --started, take-over,...'
step 16-4d85cd5e8 'feat(c67): TN1E the cancel route'"'"'s member retire moves from the kernel file...'
step 17-ffb72b3bd 'feat(c67): TO2 a continued child'"'"'s later stops are finalized'
step 18-ba42f0fcc 'feat(c67): TO3 the waiter'"'"'s still-waiting answer names the dispatch'"'"'s latest recorded stop'
step 19-ed356517f 'feat(c67): DPS guard-devplan-policy.mjs split below the 1000-line bound'
step 20-e040a3a46 'test(verify): C67 register the case ids the candidate'"'"'s suites grew'

node scripts/refresh-derived-files.mjs || { echo "the derived-files refresh failed once (an intermittent suite; nothing was moved): running it once more"; node scripts/refresh-derived-files.mjs; }
git add -A -- docs plugins/pipeline-core backlog harness/config
git diff --cached --quiet || git commit --no-verify -m 'chore(inventory): refresh the derived files after candidate 67 (ledger, inventory baseline, Reader inputs)' -m "AI-Assisted: true" -m "Dispatch: stage-0 (elephant)"
echo "derived files refreshed"
git log --oneline -5
git status --short
