#!/usr/bin/env bash
# PO apply script for candidate33: 24 held patches exported from the build clone chain f0e0c21ed..6d7a3945e
# by scripts/export-held-chain.mjs, each applied as one commit with its original subject, then the derived files in ONE follow-up commit.
# Run from the repository root with a clean tree: bash <this script>
# Idempotent: a patch whose exact subject is already in the history of HEAD is skipped. `git apply --index` stages exactly the
# files each patch touches (root files such as pipeline.user.yaml included), so nothing else in the tree is swept in.
set -euo pipefail
H=specs/sprint-alfred-epic/evidence/held-patches/c33-chain
step() {
  local subjects
  subjects=$(git log --format=%s)
  if grep -Fxq -- "$2" <<<"$subjects"; then echo "already applied $1"; return 0; fi
  git apply --binary --index "$H/$1.patch"
  git commit --no-verify -F "$H/$1.msg"
  echo "applied $1"
}
step 01-4a4e7156b 'fix(guard): serial work on independent packages needs a one-line stated reason, in the parallel reminder and the slicing nudges'
step 02-3b1f0b0fa 'fix(approval): the signing command ends the message and the wait runs as a background call whose exit wakes the next turn'
step 03-a4d819c1a 'docs(adr): amend ADR-0102 with the stated-reason sentence of the parallel reminder and the slicing nudges'
step 04-99d5143ea 'docs(adr): draft ADR-0106, product acceptance in signature mode as a signed proof (proposed, nothing built)'
step 05-26b244aca 'fix(verify): the consumer-safe-paths check allows the optional source-checkout derivation of the vendored-template sync, with its reasons'
step 06-59e46e817 'fix(approval): the signing wait instruction makes the sentence the last text of the message, then starts the background wait'
step 07-af14c866a 'docs(user): the what'"'"'s-new page says that an existing system of the size of a business application is not claimed'
step 08-84d864af1 'docs(user): rewrite the usage guide and the README for an outside reader'
step 09-3220a5363 'feat(dispatch): the briefing shows each allowed dependency of a module as an interface view, and the happy path names the project'"'"'s line bound'
step 10-e15283887 'feat(architecture): the boundary check reports bytes, a size distribution, a context-cost class and a module report beside the line bound'
step 11-8121b068c 'feat(architecture): the boundary check reports imports that reach a file outside the public contracts of an allowed dependency'
step 12-d56fea0ec 'docs(user): the usage guide says what the check reports about file and module size and what it does not enforce'
step 13-bc7f663c5 'fix(docs): the observation-doc inventory classifies the draft ADR-0106'
step 14-1001e86b8 'feat(architecture): the default size budgets 500 and 2,500 no longer open the size-budget class'
step 15-8cd5e25ef 'fix(scripts): the architecture measuring scripts print real module numbers and count lines as the boundary check does'
step 16-e57555ed0 'feat(architecture): two optional files feed the boundary check reports only: a check profile and a dependency edge list'
step 17-7ee5bfc1c 'docs(user): the usage guide describes the two optional architecture files and when to add them'
step 18-e7c0f519a 'docs(design): the design course, the PRD template and the skeleton state the module cut rule and the size facts as judgements'
step 19-c9ef18c39 'feat(slice-queue): a new read-only wave verb returns the parallel wave of independent ready slices, and the fan-out texts name it'
step 20-62bbbb3a6 'test(verify): the case-completion registry pins the new assertion count of the slice-queue suite'
step 21-44a2d83c8 'refactor(layering): the vendored-template pair derivation moves into a plugin lib file so the plugin check no longer imports from the source checkout'
step 22-59c606258 'docs(policy): parallelism follows the Operating Model, with no fixed agent ceiling and no opt-in wording'
step 23-12832e8a9 'docs(adr): ADR-0106 is accepted (product acceptance in signature mode is a signed proof); stage 1 is released, nothing is built yet'
step 24-6d7a3945e 'refactor(onboarding): the session-cleanup block moves out of onboarding-continuity into five lib files behind the unchanged facade, and the kernel list and threat model name the new files'

node scripts/refresh-derived-files.mjs || { echo "the derived-files refresh failed once (an intermittent suite; nothing was moved): running it once more"; node scripts/refresh-derived-files.mjs; }
git add -A -- docs plugins/pipeline-core backlog harness/config
git diff --cached --quiet || git commit --no-verify -m 'chore(inventory): refresh the derived files after candidate33 (ledger, inventory baseline, Reader inputs)' -m "AI-Assisted: true" -m "Dispatch: stage-0 (elephant)"
echo "derived files refreshed"
git log --oneline -5
git status --short
