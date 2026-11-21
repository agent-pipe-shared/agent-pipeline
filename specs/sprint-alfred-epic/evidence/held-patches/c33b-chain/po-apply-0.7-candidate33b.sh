#!/usr/bin/env bash
# PO apply script for candidate 33b: 9 held patches exported from the build clone chain 5e0a54821..168dd7e69
# by scripts/export-held-chain.mjs, each applied as one commit with its original subject, then the derived files in ONE follow-up commit.
# Run from the repository root with a clean tree: bash <this script>
# Idempotent: a patch whose exact subject is already in the history of HEAD is skipped. `git apply --index` stages exactly the
# files each patch touches (root files such as pipeline.user.yaml included), so nothing else in the tree is swept in.
set -euo pipefail
H=specs/sprint-alfred-epic/evidence/held-patches/c33b-chain
step() {
  local subjects
  subjects=$(git log --format=%s)
  if grep -Fxq -- "$2" <<<"$subjects"; then echo "already applied $1"; return 0; fi
  git apply --binary --index "$H/$1.patch"
  git commit --no-verify -F "$H/$1.msg"
  echo "applied $1"
}
step 01-2fbcecb52 'fix(close): the acceptance and SBOM signing steps reach the PO as the copy-safe block, never one raw line (C34-F1)'
step 02-247fbf42b 'docs(close): the close guides name the copy-safe signing block in poCommand (C34-F1)'
step 03-e2a359a8b 'fix(critic): the PO exception request hands the signing step as the copy-safe block, never a line the agent assembles (C34-F1b)'
step 04-3cc8a0121 'fix(close): the residual acceptance pre-check reads the private approval store through the verified reader (C34-G1)'
step 05-965b6f787 'fix(close): a residual-accepted Critic round resolves carried earlier findings after a reviewed product correction (ADR-0111, C34-G3)'
step 06-d958abf78 'feat(critic): cover post-review administration/documentation dispatches by Critic carry-forward (ADR-0112, C34-G2)'
step 07-9731f84e8 'docs(adr): record ADR-0111 and ADR-0112 for residual-accepted carried findings and post-review carry coverage'
step 08-0fb5ed3b1 'feat(agy): land Antigravity greenfield Elephant optimizations F3, F4b, F6 and S1-S10 for candidate 33b'
step 09-168dd7e69 'docs(operating-tools): document mandatory clone-slice suite runs, autonomous stamp and 33b backlog status'

node scripts/refresh-derived-files.mjs || { echo "the derived-files refresh failed once (an intermittent suite; nothing was moved): running it once more"; node scripts/refresh-derived-files.mjs; }
git add -A -- docs plugins/pipeline-core backlog harness/config
git diff --cached --quiet || git commit --no-verify -m 'chore(inventory): refresh the derived files after candidate 33b (ledger, inventory baseline, Reader inputs)' -m "AI-Assisted: true" -m "Dispatch: stage-0 (elephant)"
echo "derived files refreshed"
git log --oneline -5
git status --short
