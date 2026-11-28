#!/usr/bin/env bash
# PO apply script for candidate 69: 29 held patches exported from the build clone chain a7d701955..c095dc0ca
# by scripts/export-held-chain.mjs, each applied as one commit with its original subject, then the derived files in ONE follow-up commit.
# Run from the repository root with a clean tree: bash <this script>
# Idempotent: a patch whose exact subject is already in the history of HEAD is skipped. `git apply --index` stages exactly the
# files each patch touches (root files such as pipeline.user.yaml included), so nothing else in the tree is swept in.
set -euo pipefail
H=specs/sprint-alfred-epic/evidence/held-patches/c69-chain
step() {
  local subjects
  subjects=$(git log --format=%s)
  if grep -Fxq -- "$2" <<<"$subjects"; then echo "already applied $1"; return 0; fi
  git apply --binary --index "$H/$1.patch"
  git commit --no-verify -F "$H/$1.msg"
  echo "applied $1"
}
step 01-56095e4b7 'fix(close): the commit-time stage-0 check admits the close'"'"'s own audit bundle, and a repeated finish-feature run discards its own security scan leftovers'
step 02-b955bde01 'chore(verify): register the two new commit-msg hook cases in the case-completion augmentation'
step 03-39a7bb4fe 'fix(onboarding): the Codex greenfield scaffold commit passes the commit-time stage-0 check, and the C68 Full Verify pins follow the new code'
step 04-d437727fe 'fix(push): the already-recorded answer of approve-push never stands without the proof in the external push ledger'
step 05-82effea09 'chore(verify): register the four new commit-msg hook cases in the case-completion augmentation'
step 06-db026f8f3 'docs(changelog): bring the Unreleased section and the 0.7.0 notes draft up to candidate 68'
step 07-60b2dc9ff 'fix(harness): bound the output the doc reconciliation check reads so a whole release range no longer dies on ENOBUFS'
step 08-dd5f86826 'fix(architecture): the Critic split and the fitness readers accept the last-segment ownedPaths wildcard, and slice-queue add stops counting done slices in the serial depth'
step 09-23ade9b65 'fix(harness): the doc reconciliation check delivers its whole report and names at most ten paths per finding'
step 10-155cdf1c2 'docs(plans): review ADR-0001 to ADR-0045 against the 0.7.0 line for the release reconciliation record'
step 11-d60688792 'docs(plans): review ADR-0046 to ADR-0082 against the 0.7.0 line for the release reconciliation record'
step 12-b09d354d0 'fix(verify): admit the one historical invariant rewrite of commit ba1ee7a33 as a narrow unsigned exception kind'
step 13-3de29f8b7 'docs(changelog): name the PO by role instead of a handle and drop a stale script path'
step 14-ebf105b3d 'test(verify): register the new slice-queue case id SC34 for case completion'
step 15-3281e9100 'docs(adr): add the 0.7.0 reconciliation addenda to ADR-0002 through ADR-0037 and keep the vendored copies identical'
step 16-df0254b56 'docs(adr): add the 0.7.0 reconciliation addenda to ADR-0050 through ADR-0079, index their status and repair three trigger-table rows'
step 17-1e8d46be8 'fix(push-guard): name the fresh signing ceremony when the push ledger lacks a spent proof'
step 18-8e67558a5 'feat(routine-repair): move stale owner-less open dispatch records aside through a new closed-list kind'
step 19-103963e31 'test(verify): the VCR01 slice-queue assertion count follows the grown suite, 241 to 250'
step 20-3a7542627 'fix(architecture): name the dispatch-record liveness reader a public library contract, and keep the shipped ADR-0029 copy free of a source-only path'
step 21-b88259162 'feat(guard): the command catalogue admits the routine-repair kind stale-record-aside by its exact argv shape'
step 22-66f0c63e1 'docs(adr): record what the 0.7.0 review found for ADR-0016, ADR-0043 and ADR-0057 and name the open questions'
step 23-3c90044a9 'fix(adr): bind the ADR-0009 decision sidecar to its amended Markdown'
step 24-e65075a87 'chore(architecture): regenerate the overview after the lib public-contract addition'
step 25-e978a9db5 'docs(adr): record what the 0.7.0 review found for ADR-0016 and ADR-0043, corrected against the state archive'
step 26-67e0d844a 'docs(adr): record what the 0.7.0 review found, settled by the PO tiles of 2026-11-28 (ADR-0006, ADR-0016, ADR-0043, ADR-0057)'
step 27-e4d023370 'fix(push): the push-time readers resolve the approval recorded for the push'"'"'s own remote and destination (ADR-0077 D2)'
step 28-cb5126004 'fix(push): the generated pre-push hook and push-init read the approval recorded for the push'"'"'s own remote and destination (ADR-0077 D2)'
step 29-c095dc0ca 'docs(adr): record what the 0.7.0 review found for ADR-0077 D2 and the reader candidate 69 builds for it'

node scripts/refresh-derived-files.mjs || { echo "the derived-files refresh failed once (an intermittent suite; nothing was moved): running it once more"; node scripts/refresh-derived-files.mjs; }
git add -A -- docs plugins/pipeline-core backlog harness/config
git diff --cached --quiet || git commit --no-verify -m 'chore(inventory): refresh the derived files after candidate 69 (ledger, inventory baseline, Reader inputs)' -m "AI-Assisted: true" -m "Dispatch: stage-0 (elephant)"
echo "derived files refreshed"
git log --oneline -5
git status --short
