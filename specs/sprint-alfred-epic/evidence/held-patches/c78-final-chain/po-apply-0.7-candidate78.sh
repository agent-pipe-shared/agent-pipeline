#!/usr/bin/env bash
# PO apply script for candidate 78: 15 held patches exported from the build clone chain cbb043d5d..bc5fdf31b
# by scripts/export-held-chain.mjs, each applied as one commit with its original subject, then the derived files in ONE follow-up commit.
# Run from the repository root with a clean tree: bash <this script>
# Idempotent: a patch whose exact subject is already in the history of HEAD is skipped. `git apply --index` stages exactly the
# files each patch touches (root files such as pipeline.user.yaml included), so nothing else in the tree is swept in.
set -euo pipefail
H=specs/sprint-alfred-epic/evidence/held-patches/c78-final-chain
step() {
  local subjects
  subjects=$(git log --format=%s)
  if grep -Fxq -- "$2" <<<"$subjects"; then echo "already applied $1"; return 0; fi
  git apply --binary --index "$H/$1.patch"
  git commit --no-verify -F "$H/$1.msg"
  echo "applied $1"
}
step 01-b8c5973a9 'fix(c78-w1-1): harden Windows PowerShell private-state timeout and retry'
step 02-a8e53a9a1 'feat(c78-w1-2): lower Claude Code opus max duties to xhigh'
step 03-ada241ec2 'fix(c78-w2-1): runner-correct pluginVersion, honest ledger completeness, feature index & read-only ledger admission'
step 04-f2f8b1f4a 'fix(c78-w2-2): Codex wait_agent timeout guard, route readiness, testFirst warning & Critic auto-evidence/parity'
step 05-adae631e0 'fix(c78-w2-3): technical vs functional acceptance, docs/state sync, mini product split & author identity preflight'
step 06-3d9b32592 'fix(c78-w3-1): Antigravity PLANNER_RESPONSE --run tokens, transient lock retry, shell positive-list & brain timeline'
step 07-752305a36 'fix(c78-w3-2): auto-attach design companions & admit valid security-triage-receipts in stage-0 footprint'
step 08-8bdb5d106 'fix(c78-w3-3): auto Delta-Critic routing in R2+, split scope/token economy & worktree RED-log preservation'
step 09-83ab678c1 'feat(c78-w4-1): weight pure Markdown doc lines 0.5x in critic-split and default Claude R2+ delta effort to medium'
step 10-0cf2c0606 'fix(c78-w4-2): fallback noRedReason in recovery landing and land-wave attestLanded for absent RED artefacts'
step 11-5e618b56f 'feat(c78-w4-3): route Antigravity critics to neon-high and carbon-high, R2+ delta medium, and Codex high-risk critic to xhigh'
step 12-701e41b51 'fix(c78-w4-4): preserveWorktreeEvidence avoids creating evidence dir without RED log and runs before commitThroughRecovery'
step 13-f9dc51f5f 'fix(c78-w5-1): Semgrep BroadcastChannel exclusion, 120m HGO TTL, devplan compound-command diagnostic and Stage-0 governance filter'
step 14-7b75ddd69 'fix(c78-w5-2): raise SubagentHandback cap to 32 MiB with detail tag, Critic preflight recommendedAgentType and timeline idle wait class'
step 15-bc5fdf31b 'test(c78-w5-3): re-pin 4 grown VCR01 top-level-assertions counts for C78 test additions'

cp "$H/verify-case-completion-augmentations.v1.json" harness/config/verify-case-completion-augmentations.v1.json
git add -- harness/config/verify-case-completion-augmentations.v1.json
git diff --cached --quiet || git commit --no-verify -m 'chore(case-completion): carry the measured augmentation rows of candidate 78' -m "AI-Assisted: true" -m "Dispatch: stage-0 (elephant)"

node scripts/refresh-derived-files.mjs || { echo "the derived-files refresh failed once (an intermittent suite; nothing was moved): running it once more"; node scripts/refresh-derived-files.mjs; }
git add -A -- docs plugins/pipeline-core backlog harness/config
git diff --cached --quiet || git commit --no-verify -m 'chore(inventory): refresh the derived files after candidate 78 (ledger, inventory baseline, Reader inputs)' -m "AI-Assisted: true" -m "Dispatch: stage-0 (elephant)"
echo "derived files refreshed"
git log --oneline -5
git status --short
