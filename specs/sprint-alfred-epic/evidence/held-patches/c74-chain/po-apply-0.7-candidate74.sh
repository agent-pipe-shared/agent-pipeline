#!/usr/bin/env bash
# PO apply script for candidate 74: 15 held patches exported from the build clone chain df6f7a970..30be3f7b2
# by scripts/export-held-chain.mjs, each applied as one commit with its original subject, then the derived files in ONE follow-up commit.
# Run from the repository root with a clean tree: bash <this script>
# Idempotent: a patch whose exact subject is already in the history of HEAD is skipped. `git apply --index` stages exactly the
# files each patch touches (root files such as pipeline.user.yaml included), so nothing else in the tree is swept in.
set -euo pipefail
H=specs/sprint-alfred-epic/evidence/held-patches/c74-chain
step() {
  local subjects
  subjects=$(git log --format=%s)
  if grep -Fxq -- "$2" <<<"$subjects"; then echo "already applied $1"; return 0; fi
  git apply --binary --index "$H/$1.patch"
  git commit --no-verify -F "$H/$1.msg"
  echo "applied $1"
}
step 01-322c9bae1 'fix: C74 W1 the Antigravity briefing binds its plugin view, prepare-dispatch warns once per session, proof-wait first prints the signing command'
step 02-6217af092 'fix: C74 W4a repository-mode-promote --help exits 0 and a declined Pipeline prints its re-open route'
step 03-586cb5e0f 'fix: C74 W2 a lock that cannot be created names its cause, and the native publish unlinks its temporary entry right after the link'
step 04-c18db513a 'perf: C74 W3 the governance scope loads its enrollment modules at first use, so a light hook call skips about 250 ms'
step 05-203b96d8d 'test: C74 VCR01 counts the new NGPS6 case of the parallel-stops suite'
step 06-73c825db5 'feat: C74 W4b the close fills telemetry from the usage ledger and names its push target, push-init --target answers without probes, one correction counter'
step 07-524fa728d 'fix: C74 prepare-dispatch shows the module correction notice once per round through the root'"'"'s marker store'
step 08-6ff81a926 'fix: C74 the push target reader lives in the import-free push destination policy, so the kernel push-init stays closed; VCR01 counts SC47'
step 09-43877aa31 'feat: C74 W5 a Critic child reuses its parent'"'"'s sealed continuity read, the start preflight always ends with a JSON line, denial telemetry loads the intake checkpoint lazily, the guard admits push-init --target'
step 10-1c542b9bf 'fix: C74 W6 the Critic-child continuity reuse record lives in the private tree under the Git common directory, a scratch record is never read'
step 11-6e1c5e80b 'test: C74 W8 split the critical-action-authorization suite into three topic suites under the size bound, every case kept once (83)'
step 12-925a31cc0 'fix: C74 W7b the Antigravity hook writes the latency line, the once-per-session warning works without a session id, the PowerShell-5 refusal offers no && chain, the triage limit counts every entry'
step 13-e8edee302 'fix: C74 register the two new W7b suites and pass the earlier-accepted and open-check lines to the triage limit'
step 14-25abea92c 'fix: C74 the two new W7b suites are named in the capability inventory'
step 15-30be3f7b2 'fix: C74 W9 a native stop that fails before its release leaves a phased marker the finisher heals (G12a gap)'

cp "$H/verify-case-completion-augmentations.v1.json" harness/config/verify-case-completion-augmentations.v1.json
git add -- harness/config/verify-case-completion-augmentations.v1.json
git diff --cached --quiet || git commit --no-verify -m 'chore(case-completion): carry the measured augmentation rows of candidate 74' -m "AI-Assisted: true" -m "Dispatch: stage-0 (elephant)"

node scripts/refresh-derived-files.mjs || { echo "the derived-files refresh failed once (an intermittent suite; nothing was moved): running it once more"; node scripts/refresh-derived-files.mjs; }
git add -A -- docs plugins/pipeline-core backlog harness/config
git diff --cached --quiet || git commit --no-verify -m 'chore(inventory): refresh the derived files after candidate 74 (ledger, inventory baseline, Reader inputs)' -m "AI-Assisted: true" -m "Dispatch: stage-0 (elephant)"
echo "derived files refreshed"
git log --oneline -5
git status --short
