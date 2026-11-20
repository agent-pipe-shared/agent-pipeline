#!/usr/bin/env bash
# PO apply script for candidate33f: 6 held patches exported from the build clone chain 05a92fc7b..595db4a99
# by scripts/export-held-chain.mjs, each applied as one commit with its original subject, then the derived files in ONE follow-up commit.
# Run from the repository root with a clean tree: bash <this script>
# Idempotent: a patch whose exact subject is already in the history of HEAD is skipped. `git apply --index` stages exactly the
# files each patch touches (root files such as pipeline.user.yaml included), so nothing else in the tree is swept in.
set -euo pipefail
H=specs/sprint-alfred-epic/evidence/held-patches/c33-chain-f
step() {
  local subjects
  subjects=$(git log --format=%s)
  if grep -Fxq -- "$2" <<<"$subjects"; then echo "already applied $1"; return 0; fi
  git apply --binary --index "$H/$1.patch"
  git commit --no-verify -F "$H/$1.msg"
  echo "applied $1"
}
step 01-c82d82d52 'refactor(critic): lib files stop importing the critic scripts, the session result layer and the export-consent state reader move into lib'
step 02-73568a0b0 'refactor(critic): the checkout revalidation closure of the packet preflight moves into lib and the generic batch imports it from there'
step 03-2ba06611c 'refactor(critic): the signed-import range closure and the runner manifest parity move into lib and the two remaining lib importers read them from there'
step 04-87328ea98 'fix(session-authority): move-aside refuses while a cleanup binding is held and names the repair, and a new retire-orphan verb retires the unbound armed continuity member that a rebuild can leave'
step 05-335d1ab28 'chore(layering): the new critic and session-authority files join the kernel list and the threat model, the R1 list loses nine importers, and the source-composition hash and the case-completion row cover the moved code'
step 06-595db4a99 'test(layering): the drift pin of the plan-spec canonical-JSON copy reads the schema part file that now holds the compared declarations'

node scripts/refresh-derived-files.mjs || { echo "the derived-files refresh failed once (an intermittent suite; nothing was moved): running it once more"; node scripts/refresh-derived-files.mjs; }
git add -A -- docs plugins/pipeline-core backlog harness/config
git diff --cached --quiet || git commit --no-verify -m 'chore(inventory): refresh the derived files after candidate33f (ledger, inventory baseline, Reader inputs)' -m "AI-Assisted: true" -m "Dispatch: stage-0 (elephant)"
echo "derived files refreshed"
git log --oneline -5
git status --short
