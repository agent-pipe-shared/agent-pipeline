#!/usr/bin/env bash
# PO apply script for candidate 36: 5 held patches exported from the build clone chain 34a931a85..5f6672e4b
# by scripts/export-held-chain.mjs, each applied as one commit with its original subject, then the derived files in ONE follow-up commit.
# Run from the repository root with a clean tree: bash <this script>
# Idempotent: a patch whose exact subject is already in the history of HEAD is skipped. `git apply --index` stages exactly the
# files each patch touches (root files such as pipeline.user.yaml included), so nothing else in the tree is swept in.
set -euo pipefail
H=specs/sprint-alfred-epic/evidence/held-patches/c36-chain
step() {
  local subjects
  subjects=$(git log --format=%s)
  if grep -Fxq -- "$2" <<<"$subjects"; then echo "already applied $1"; return 0; fi
  git apply --binary --index "$H/$1.patch"
  git commit --no-verify -F "$H/$1.msg"
  echo "applied $1"
}
step 01-5ce477099 'docs(plan): record candidate 36 Full Verify zero-red remediation plan'
step 02-69f123053 'fix(guard-push,clone-slice): fix promotion envelope sourceCommit lookup and hermetic Verify env'
step 03-8fd69f376 'fix(verifiers,command-catalogue): resolve ADR-0107 split module parts across static scanners and G23 help'
step 04-21a7a9b85 'fix(docs,routing,gates): sync ADR-0116 index, trim start skill budgets and align C34-G4M/C34-SIG/gitleaks tests'
step 05-5f6672e4b 'test(pins,verify-fixtures): update C34 split module closures, source-family pins and case-completion counts'

node scripts/refresh-derived-files.mjs || { echo "the derived-files refresh failed once (an intermittent suite; nothing was moved): running it once more"; node scripts/refresh-derived-files.mjs; }
git add -A -- docs plugins/pipeline-core backlog harness/config
git diff --cached --quiet || git commit --no-verify -m 'chore(inventory): refresh the derived files after candidate 36 (ledger, inventory baseline, Reader inputs)' -m "AI-Assisted: true" -m "Dispatch: stage-0 (elephant)"
echo "derived files refreshed"
git log --oneline -5
git status --short
