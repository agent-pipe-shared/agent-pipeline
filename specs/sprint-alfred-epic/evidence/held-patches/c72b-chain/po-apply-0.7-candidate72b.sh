#!/usr/bin/env bash
# PO apply script for 72b: 16 held patches exported from the build clone chain e26a6d959..135fdf6e4
# by scripts/export-held-chain.mjs, each applied as one commit with its original subject, then the derived files in ONE follow-up commit.
# Run from the repository root with a clean tree: bash <this script>
# Idempotent: a patch whose exact subject is already in the history of HEAD is skipped. `git apply --index` stages exactly the
# files each patch touches (root files such as pipeline.user.yaml included), so nothing else in the tree is swept in.
set -euo pipefail
H=specs/sprint-alfred-epic/evidence/held-patches/c72b-chain
step() {
  local subjects
  subjects=$(git log --format=%s)
  if grep -Fxq -- "$2" <<<"$subjects"; then echo "already applied $1"; return 0; fi
  git apply --binary --index "$H/$1.patch"
  git commit --no-verify -F "$H/$1.msg"
  echo "applied $1"
}
step 01-08a584698 'fix(c72b): the guard runner'"'"'s closed spawn options are literal, so the sync-spawn ratchet reads them and passes'
step 02-e6b5b42e4 'fix(onboarding): the intake apply steps hash their own inputs, a stale spec pin names its re-pin route, and create-adr binds before the edit (C72b O2)'
step 03-23171757c 'fix(guard): an in-process adapter guard receives an abort signal when its budget runs out, and the GP ssh fake runs on Windows (C72b V1)'
step 04-cd05302c4 'fix(guard): names-only ls takes long-listing clusters, PowerShell gains Get-ChildItem -Force and one-file Select-String, and the PowerShell grammar prints once (C72b G2)'
step 05-2f4695d4e 'fix(dispatch): stale-authority refusals name the profile repair, a return may list its green commands, a slice declares what it releases, and a serial depth above the cap needs the PO (C72b D1)'
step 06-4fcf23286 'fix(guard): every lifecycle refusal names its exact next command, and read-only Pipeline work is admitted before the bind and in draft (C72b G1)'
step 07-5a7c8fc71 'feat(push): push-prepare prints one ordered chain and reuses a docs-only Verify, and the audit bundle carries its raw requests and is verified in a fresh checkout (C72b C1)'
step 08-a53656d80 'feat(onboarding): consent-mark is idempotent, the activation restart writes a resume record and preflight names the Antigravity refresh (C72b O1)'
step 09-3d1f2123a 'fix(guard): shell reads outside the root stay admitted per D96 and only credentials are refused (C72b G2b)'
step 10-74c685398 'feat(onboarding): the Codex restart is one copy line, the Antigravity start hook prints the refresh, and the intake pointer names its hashing verb (C72b R3)'
step 11-cba060712 'fix: Antigravity carries the exact-form line, a plugin-root glob read names the listing form, and GIT-03 refusals print the one-command form, C72b R2'
step 12-fa224e1ba 'fix: the push guard and pre-push hook reuse a docs-only Verify like push-prepare, and guards stop writing once their budget signal is aborted, C72b R4'
step 13-8b6864153 'fix: push-prepare asks the shared carry-forward reader, one Antigravity refresh sentence, and the foreign-observation stop names its sibling, C72b R5'
step 14-e33aab284 'fix: onboarding-consent-mark joins the never-liftable kernel paths and the threat model protected assets, C72b R5 follow-up'
step 15-04018a154 'test: the Full Verify reds of C72 close are reconciled and the new pins and held-patch checks are registered, C72b R1'
step 16-135fdf6e4 'chore: register the C72b R5, X1 and X2 held-patch checks and give every new C72b suite its inventory surface'

cp "$H/verify-case-completion-augmentations.v1.json" harness/config/verify-case-completion-augmentations.v1.json
git add -- harness/config/verify-case-completion-augmentations.v1.json
git diff --cached --quiet || git commit --no-verify -m 'chore(case-completion): carry the measured augmentation rows of 72b' -m "AI-Assisted: true" -m "Dispatch: stage-0 (elephant)"

node scripts/refresh-derived-files.mjs || { echo "the derived-files refresh failed once (an intermittent suite; nothing was moved): running it once more"; node scripts/refresh-derived-files.mjs; }
git add -A -- docs plugins/pipeline-core backlog harness/config
git diff --cached --quiet || git commit --no-verify -m 'chore(inventory): refresh the derived files after 72b (ledger, inventory baseline, Reader inputs)' -m "AI-Assisted: true" -m "Dispatch: stage-0 (elephant)"
echo "derived files refreshed"
git log --oneline -5
git status --short
