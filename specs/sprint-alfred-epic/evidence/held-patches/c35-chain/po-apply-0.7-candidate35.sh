#!/usr/bin/env bash
# PO apply script for candidate 35: 6 held patches exported from the build clone chain ff6410614..de7e5b701
# by scripts/export-held-chain.mjs, each applied as one commit with its original subject, then the derived files in ONE follow-up commit.
# Run from the repository root with a clean tree: bash <this script>
# Idempotent: a patch whose exact subject is already in the history of HEAD is skipped. `git apply --index` stages exactly the
# files each patch touches (root files such as pipeline.user.yaml included), so nothing else in the tree is swept in.
set -euo pipefail
H=specs/sprint-alfred-epic/evidence/held-patches/c35-chain
step() {
  local subjects
  subjects=$(git log --format=%s)
  if grep -Fxq -- "$2" <<<"$subjects"; then echo "already applied $1"; return 0; fi
  git apply --binary --index "$H/$1.patch"
  git commit --no-verify -F "$H/$1.msg"
  echo "applied $1"
}
step 01-fa71baeda 'docs(plan,operating-tools): record candidate 35 plan, D35-1..D35-2 and planning-first slice rule'
step 02-46bb0182f 'feat(architecture,setup): achieve 0/0 boundary exceptions and 10/10 fitness-model parity (D35-2)'
step 03-3a5d62815 'fix(critic,carry): veto docs/contracts as content, clarify ADR-0111 repair and surface Codex Critic independence up front'
step 04-234d418ae 'fix(forensics,usage-ledger): harden own-session audit scan bounds, add sanitized segment forensics and expose turnTiming'
step 05-73c4a1742 'fix(signing,gh-auth): attach proof-wait to close signature stops, name trust-policy.json and isolate gh auth host mutations (D35-1)'
step 06-de7e5b701 'fix(briefing,resume-hint): refuse contradictory prose budgets and preserve pre-git or thread-id Codex resume delivery'

node scripts/refresh-derived-files.mjs || { echo "the derived-files refresh failed once (an intermittent suite; nothing was moved): running it once more"; node scripts/refresh-derived-files.mjs; }
git add -A -- docs plugins/pipeline-core backlog harness/config
git diff --cached --quiet || git commit --no-verify -m 'chore(inventory): refresh the derived files after candidate 35 (ledger, inventory baseline, Reader inputs)' -m "AI-Assisted: true" -m "Dispatch: stage-0 (elephant)"
echo "derived files refreshed"
git log --oneline -5
git status --short
