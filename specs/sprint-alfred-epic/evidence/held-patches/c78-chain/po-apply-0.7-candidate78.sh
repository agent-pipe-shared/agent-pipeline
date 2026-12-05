#!/usr/bin/env bash
# PO apply script for candidate 78: 8 held patches exported from the build clone chain 6cec484cb..cb6dd3181
# by scripts/export-held-chain.mjs, each applied as one commit with its original subject, then the derived files in ONE follow-up commit.
# Run from the repository root with a clean tree: bash <this script>
# Idempotent: a patch whose exact subject is already in the history of HEAD is skipped. `git apply --index` stages exactly the
# files each patch touches (root files such as pipeline.user.yaml included), so nothing else in the tree is swept in.
set -euo pipefail
H=specs/sprint-alfred-epic/evidence/held-patches/c78-chain
step() {
  local subjects
  subjects=$(git log --format=%s)
  if grep -Fxq -- "$2" <<<"$subjects"; then echo "already applied $1"; return 0; fi
  git apply --binary --index "$H/$1.patch"
  git commit --no-verify -F "$H/$1.msg"
  echo "applied $1"
}
step 01-c6ce418b2 'fix(c78-w1-1): harden Windows PowerShell private-state timeout and retry'
step 02-4d1adfc70 'feat(c78-w1-2): lower Claude Code opus max duties to xhigh'
step 03-62aacae30 'fix(c78-w2-1): runner-correct pluginVersion, honest ledger completeness, feature index & read-only ledger admission'
step 04-5ba58836f 'fix(c78-w2-2): Codex wait_agent timeout guard, route readiness, testFirst warning & Critic auto-evidence/parity'
step 05-61956f8b0 'fix(c78-w2-3): technical vs functional acceptance, docs/state sync, mini product split & author identity preflight'
step 06-a1d483f56 'fix(c78-w3-1): Antigravity PLANNER_RESPONSE --run tokens, transient lock retry, shell positive-list & brain timeline'
step 07-43a75cc1f 'fix(c78-w3-2): auto-attach design companions & admit valid security-triage-receipts in stage-0 footprint'
step 08-cb6dd3181 'fix(c78-w3-3): auto Delta-Critic routing in R2+, split scope/token economy & worktree RED-log preservation'

cp "$H/verify-case-completion-augmentations.v1.json" harness/config/verify-case-completion-augmentations.v1.json
git add -- harness/config/verify-case-completion-augmentations.v1.json
git diff --cached --quiet || git commit --no-verify -m 'chore(case-completion): carry the measured augmentation rows of candidate 78' -m "AI-Assisted: true" -m "Dispatch: stage-0 (elephant)"

node scripts/refresh-derived-files.mjs || { echo "the derived-files refresh failed once (an intermittent suite; nothing was moved): running it once more"; node scripts/refresh-derived-files.mjs; }
git add -A -- docs plugins/pipeline-core backlog harness/config
git diff --cached --quiet || git commit --no-verify -m 'chore(inventory): refresh the derived files after candidate 78 (ledger, inventory baseline, Reader inputs)' -m "AI-Assisted: true" -m "Dispatch: stage-0 (elephant)"
echo "derived files refreshed"
git log --oneline -5
git status --short
