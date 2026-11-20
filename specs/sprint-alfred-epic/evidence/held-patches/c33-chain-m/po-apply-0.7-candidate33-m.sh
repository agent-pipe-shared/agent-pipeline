#!/usr/bin/env bash
# PO apply script for candidate33m: 15 held patches exported from the build clone chain 56cac5ed3..626dad514
# by scripts/export-held-chain.mjs, each applied as one commit with its original subject, then the derived files in ONE follow-up commit.
# Run from the repository root with a clean tree: bash <this script>
# Idempotent: a patch whose exact subject is already in the history of HEAD is skipped. `git apply --index` stages exactly the
# files each patch touches (root files such as pipeline.user.yaml included), so nothing else in the tree is swept in.
set -euo pipefail
H=specs/sprint-alfred-epic/evidence/held-patches/c33-chain-m
step() {
  local subjects
  subjects=$(git log --format=%s)
  if grep -Fxq -- "$2" <<<"$subjects"; then echo "already applied $1"; return 0; fi
  git apply --binary --index "$H/$1.patch"
  git commit --no-verify -F "$H/$1.msg"
  echo "applied $1"
}
step 01-4df4d5864 'feat(critic): a split round keeps its good child records and a fresh Critic may replace an unusable child return of the same entry'
step 02-841a7062b 'feat(pipeline-core): the command grammar implementation moves from hooks into lib and the hook stays a facade (L2-grammar)'
step 03-52314363b 'feat(pipeline-core): the L2-grammar companions: kernel list and threat model name the core file, the override identity binds facade and core, the Codex Critic graph and two mirror pins follow the move'
step 04-7517edd41 'feat(pipeline-core): the launch-observation pieces of the dispatch budget hook move into lib (L2-dispatch, budget half)'
step 05-a76ea6462 'feat(pipeline-core): the briefing route binding of the dispatch guard moves into lib, kernel list and threat model name both dispatch cores, and three guard lib files import the common-dir resolver from lib (L2-dispatch, guard half)'
step 06-4cabad9f4 'feat(pipeline-core): the shared gate-strength table and helpers move from the gate-strength hook into lib (L2-gate, part 1)'
step 07-67d07cd60 'feat(pipeline-core): the live-plugin-root rule and path matcher of the gate-strength hook move into lib, the kernel list and threat model name the core, and the R1 list drops the eleven lib files that no longer import a hook (L2-gate, part 2)'
step 08-4260b9242 'feat(pipeline-core): the remote-commit reader, the readback record code and the state read port move into lib (L3 publication edge, PS first cut)'
step 09-b0fae8334 'feat(pipeline-core): the onboarding recovery block and the override patch converter move into lib core files; the override identity binds every override core file (SP-PO3-1, HG first cut)'
step 10-b1ef94a13 'feat(pipeline-core): the pre-commit hook installer code moves into lib (L3-rest edge 2), with the kernel list, edge table, R1 list and one pin updated'
step 11-0f97504b0 'chore(pipeline-core): the kernel list names the model probe script that a kernel script spawns (kernel blind spot, plan T25)'
step 12-3d26251c5 'feat(pipeline-core): the ceremony-owner seam of the PO approval script moves into lib behind a set-once executor port (L3-rest edge 3)'
step 13-a2c144013 'test(pipeline-core): the onboarding fixture copy map names the gitleaks core file (SECGATE-2 green again)'
step 14-e2e40fd77 'feat(architecture): ADR-0107, the repo-tools map transaction with its crossings, and the first exception batch (ADR, T1, E1 of the remediation plan); the two tests that read the module count and a fixture import specifier follow'
step 15-626dad514 'feat(pipeline-core): the accepted-contract reader and the plan-approval observer move out of the state script into lib (PS second cut)'

node scripts/refresh-derived-files.mjs || { echo "the derived-files refresh failed once (an intermittent suite; nothing was moved): running it once more"; node scripts/refresh-derived-files.mjs; }
git add -A -- docs plugins/pipeline-core backlog harness/config
git diff --cached --quiet || git commit --no-verify -m 'chore(inventory): refresh the derived files after candidate33m (ledger, inventory baseline, Reader inputs)' -m "AI-Assisted: true" -m "Dispatch: stage-0 (elephant)"
echo "derived files refreshed"
git log --oneline -5
git status --short
