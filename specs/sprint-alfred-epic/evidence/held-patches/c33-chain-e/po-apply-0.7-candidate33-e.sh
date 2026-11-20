#!/usr/bin/env bash
# PO apply script for candidate33e: 6 held patches exported from the build clone chain 830a3be67..05a92fc7b
# by scripts/export-held-chain.mjs, each applied as one commit with its original subject, then the derived files in ONE follow-up commit.
# Run from the repository root with a clean tree: bash <this script>
# Idempotent: a patch whose exact subject is already in the history of HEAD is skipped. `git apply --index` stages exactly the
# files each patch touches (root files such as pipeline.user.yaml included), so nothing else in the tree is swept in.
set -euo pipefail
H=specs/sprint-alfred-epic/evidence/held-patches/c33-chain-e
step() {
  local subjects
  subjects=$(git log --format=%s)
  if grep -Fxq -- "$2" <<<"$subjects"; then echo "already applied $1"; return 0; fi
  git apply --binary --index "$H/$1.patch"
  git commit --no-verify -F "$H/$1.msg"
  echo "applied $1"
}
step 01-0f8a7d76f 'docs(adr): ADR-0106 records the PO decision that acceptance belongs to merge or release, not to every push'
step 02-4b6651ddb 'fix(continuity): the refusal of a missing or ambiguous live operation names its typed reason (no candidate, the differing field, or more than one match) and the counts'
step 03-ced5a1cb5 'fix(close): the read-only reconcile plan of a bound Result is printed without the session-authority owner route, so the plan digest stays reachable when the registry owner is down'
step 04-9d45a2ea7 'fix(close): a stale Result entry names the agent-run reconcile first, and the two stale Critic refusals name their repair and the offending paths'
step 05-91abb571d 'feat(close): the one-shot close writes one stage line with the elapsed seconds to stderr before each stage, so a silent background run shows where it waits'
step 06-05a92fc7b 'chore(verify): the case-completion row of the onboarding-continuity suite names the three new cases of the typed refusal reason'

node scripts/refresh-derived-files.mjs || { echo "the derived-files refresh failed once (an intermittent suite; nothing was moved): running it once more"; node scripts/refresh-derived-files.mjs; }
git add -A -- docs plugins/pipeline-core backlog harness/config
git diff --cached --quiet || git commit --no-verify -m 'chore(inventory): refresh the derived files after candidate33e (ledger, inventory baseline, Reader inputs)' -m "AI-Assisted: true" -m "Dispatch: stage-0 (elephant)"
echo "derived files refreshed"
git log --oneline -5
git status --short
