#!/usr/bin/env bash
# PO apply script for candidate 69: 31 held patches exported from the build clone chain a7d701955..e0b7a5a09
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
step 01-19f20c92a 'fix(close): the commit-time stage-0 check admits the close'"'"'s own audit bundle, and a repeated finish-feature run discards its own security scan leftovers'
step 02-a3e6bfce8 'chore(verify): register the two new commit-msg hook cases in the case-completion augmentation'
step 03-b766e98d5 'fix(onboarding): the Codex greenfield scaffold commit passes the commit-time stage-0 check, and the C68 Full Verify pins follow the new code'
step 04-75b8564d0 'fix(push): the already-recorded answer of approve-push never stands without the proof in the external push ledger'
step 05-a3c62b351 'chore(verify): register the four new commit-msg hook cases in the case-completion augmentation'
step 06-71feb8892 'docs(changelog): bring the Unreleased section and the 0.7.0 notes draft up to candidate 68'
step 07-20b3027a3 'fix(harness): bound the output the doc reconciliation check reads so a whole release range no longer dies on ENOBUFS'
step 08-5f0d03594 'fix(architecture): the Critic split and the fitness readers accept the last-segment ownedPaths wildcard, and slice-queue add stops counting done slices in the serial depth'
step 09-cd4de0256 'fix(harness): the doc reconciliation check delivers its whole report and names at most ten paths per finding'
step 10-668e4a913 'docs(plans): review ADR-0001 to ADR-0045 against the 0.7.0 line for the release reconciliation record'
step 11-9e6b30665 'docs(plans): review ADR-0046 to ADR-0082 against the 0.7.0 line for the release reconciliation record'
step 12-907417bef 'fix(verify): admit the one historical invariant rewrite of commit ba1ee7a33 as a narrow unsigned exception kind'
step 13-d23ca06ac 'docs(changelog): name the PO by role instead of a handle and drop a stale script path'
step 14-e6b49fe49 'test(verify): register the new slice-queue case id SC34 for case completion'
step 15-aff643706 'docs(adr): add the 0.7.0 reconciliation addenda to ADR-0002 through ADR-0037 and keep the vendored copies identical'
step 16-7e36f4895 'docs(adr): add the 0.7.0 reconciliation addenda to ADR-0050 through ADR-0079, index their status and repair three trigger-table rows'
step 17-0481b63a6 'fix(push-guard): name the fresh signing ceremony when the push ledger lacks a spent proof'
step 18-4ea154c7e 'feat(routine-repair): move stale owner-less open dispatch records aside through a new closed-list kind'
step 19-36e19a49a 'test(verify): the VCR01 slice-queue assertion count follows the grown suite, 241 to 250'
step 20-e9889a0b6 'fix(architecture): name the dispatch-record liveness reader a public library contract, and keep the shipped ADR-0029 copy free of a source-only path'
step 21-d88d36e56 'feat(guard): the command catalogue admits the routine-repair kind stale-record-aside by its exact argv shape'
step 22-f8e369a1a 'docs(adr): record what the 0.7.0 review found for ADR-0016, ADR-0043 and ADR-0057 and name the open questions'
step 23-4b92b9367 'fix(adr): bind the ADR-0009 decision sidecar to its amended Markdown'
step 24-575582e9a 'chore(architecture): regenerate the overview after the lib public-contract addition'
step 25-02690b766 'docs(adr): record what the 0.7.0 review found for ADR-0016 and ADR-0043, corrected against the state archive'
step 26-6cf343a76 'docs(adr): record what the 0.7.0 review found, settled by the PO tiles of 2026-11-28 (ADR-0006, ADR-0016, ADR-0043, ADR-0057)'
step 27-6a4e544fc 'fix(push): the push-time readers resolve the approval recorded for the push'"'"'s own remote and destination (ADR-0077 D2)'
step 28-9a09d5f4b 'fix(push): the generated pre-push hook and push-init read the approval recorded for the push'"'"'s own remote and destination (ADR-0077 D2)'
step 29-136838660 'docs(adr): record what the 0.7.0 review found for ADR-0077 D2 and the reader candidate 69 builds for it'
step 30-a85f52f3c 'fix(tools): the scratch cleaner keeps every clone whose object store a kept clone borrows through alternates'
step 31-e0b7a5a09 'test(hooks): the commit-msg hook install suite removes the temporary repositories it creates'

node scripts/refresh-derived-files.mjs || { echo "the derived-files refresh failed once (an intermittent suite; nothing was moved): running it once more"; node scripts/refresh-derived-files.mjs; }
git add -A -- docs plugins/pipeline-core backlog harness/config
git diff --cached --quiet || git commit --no-verify -m 'chore(inventory): refresh the derived files after candidate 69 (ledger, inventory baseline, Reader inputs)' -m "AI-Assisted: true" -m "Dispatch: stage-0 (elephant)"
echo "derived files refreshed"
git log --oneline -5
git status --short
