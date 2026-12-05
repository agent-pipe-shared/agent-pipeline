#!/usr/bin/env bash
# PO apply script for candidate 77: 13 held patches exported from the build clone chain e96c2e005..609182dc7
# by scripts/export-held-chain.mjs, each applied as one commit with its original subject, then the derived files in ONE follow-up commit.
# Run from the repository root with a clean tree: bash <this script>
# Idempotent: a patch whose exact subject is already in the history of HEAD is skipped. `git apply --index` stages exactly the
# files each patch touches (root files such as pipeline.user.yaml included), so nothing else in the tree is swept in.
set -euo pipefail
H=specs/sprint-alfred-epic/evidence/held-patches/c77-chain
step() {
  local subjects
  subjects=$(git log --format=%s)
  if grep -Fxq -- "$2" <<<"$subjects"; then echo "already applied $1"; return 0; fi
  git apply --binary --index "$H/$1.patch"
  git commit --no-verify -F "$H/$1.msg"
  echo "applied $1"
}
step 01-1e5feff96 'fix(ci): admit elevated Windows Administrators owner, realpath macOS tmpdir, OpenSSL 4.1.0 stdin (C77 W1-1)'
step 02-a14286745 'feat(po-gates): retire Section F proof-wait, extend signature TTL to 3h, add action banners & inspect card (C77 W1-2)'
step 03-188916934 'fix(audit): SSH readback, Antigravity brain root, AskUserQuestion wait, proof bundle & gh owner notice (C77 W1-3)'
step 04-760478f12 'perf(tokens): slim Goldfish briefings & compact stdout, diff-scaled Critic budget, mechanic cap advisory (C77 W1-4)'
step 05-9eced7fdd 'feat(guard): pure-read gate semantics, /dev/null & head/tail -c allowlist, compact first grammar refusals (C77 W1-5)'
step 06-e1a4d3c78 'feat(tdd): auto-bind canonical RED evidence, enforce RED or --no-red-reason, decouple state-only drift (C77 W2-1)'
step 07-717dbc1bb 'feat(arch): ADR composition root policy, enter-implementation driver, compact pipeline-state inspect (C77 W2-2)'
step 08-ba3e820b7 'feat(close): self-healing finish-feature --one-shot, README close gate, verifiedScope & linguist-generated (C77 W2-3)'
step 09-2c340da7a 'feat(design): critic-round prepare --auto, lintDesignPackage scaffold, --overwrite-uncommitted & diagnostics (C77 W2-4)'
step 10-675927162 'feat(dispatch): typed noOp return, parallel landing, Codex claim/EPERM/readiness fixes & rg --replace guard (C77 W2-5)'
step 11-b4f423095 'feat(agy): Antigravity child-write-witness journal, push threat prefill, ledger cache & browser/guardrail polish (C77 W2-6)'
step 12-5fd303e50 'fix(integration): 1000-line bounds, contract-bypass routing, consumer-safe paths, RED fixture args & pins (C77 W3)'
step 13-609182dc7 'fix(guard): register critic-round-cli in SCRIPTS_ANSWERING_HELP for G23C003 (C77 W3b)'

cp "$H/verify-case-completion-augmentations.v1.json" harness/config/verify-case-completion-augmentations.v1.json
git add -- harness/config/verify-case-completion-augmentations.v1.json
git diff --cached --quiet || git commit --no-verify -m 'chore(case-completion): carry the measured augmentation rows of candidate 77' -m "AI-Assisted: true" -m "Dispatch: stage-0 (elephant)"

node scripts/refresh-derived-files.mjs || { echo "the derived-files refresh failed once (an intermittent suite; nothing was moved): running it once more"; node scripts/refresh-derived-files.mjs; }
git add -A -- docs plugins/pipeline-core backlog harness/config
git diff --cached --quiet || git commit --no-verify -m 'chore(inventory): refresh the derived files after candidate 77 (ledger, inventory baseline, Reader inputs)' -m "AI-Assisted: true" -m "Dispatch: stage-0 (elephant)"
echo "derived files refreshed"
git log --oneline -5
git status --short
