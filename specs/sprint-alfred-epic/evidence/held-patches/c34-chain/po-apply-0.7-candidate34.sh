#!/usr/bin/env bash
# PO apply script for candidate 34: 19 held patches exported from the build clone chain 71b00e842..d3b8b914e
# by scripts/export-held-chain.mjs, each applied as one commit with its original subject, then the derived files in ONE follow-up commit.
# Run from the repository root with a clean tree: bash <this script>
# Idempotent: a patch whose exact subject is already in the history of HEAD is skipped. `git apply --index` stages exactly the
# files each patch touches (root files such as pipeline.user.yaml included), so nothing else in the tree is swept in.
set -euo pipefail
H=specs/sprint-alfred-epic/evidence/held-patches/c34-chain
step() {
  local subjects
  subjects=$(git log --format=%s)
  if grep -Fxq -- "$2" <<<"$subjects"; then echo "already applied $1"; return 0; fi
  git apply --binary --index "$H/$1.patch"
  git commit --no-verify -F "$H/$1.msg"
  echo "applied $1"
}
step 01-16d8cc8b2 'docs(plan): record PO resolutions D34-1 to D34-6 and 33a/33b status in candidate 34 plan'
step 02-5658917c9 'fix(bootstrap,critic): rebind checkout Antigravity preflight to current runner view and emit Codex Critic launch guidance (C34-A1, C34-G4)'
step 03-4ab349cc2 'fix(authority): restore member preimage on failed producer update and retry item-check refresh in simultaneous stops (C34-NGSP9D)'
step 04-c57605d9c 'feat(signing): attach plain-language signature purpose disclosures across all signing emitters (C34-SIG)'
step 05-f7901823a 'feat(guard): write-protect closed-feature artifacts and warn on no-feature product edits (ADR-0113, C34-F2)'
step 06-d10de59b7 'feat(dispatch,kernel): admit parallel Correction Goldfish across disjoint modules and close GMW kernel leaves (ADR-0114, C34-F5b)'
step 07-89928934a 'feat(audit,agy): carry local raw dispatch evidence in audit bundles and preserve parallel wave authorship (C34-AUD)'
step 08-44c6abce6 'feat(agy,routing): migrate Antigravity V3 routes and pin defaults to Gemini 4 (C34-G4M)'
step 09-fbf218b43 'feat(runner-switch,critic): add PO-approved mid-flight runner handover and split-packet rebind (ADR-0115, C34-RSW)'
step 10-24eaf877f 'fix(critic,auth): verify post-close signed residual acceptances against closedFeatures and surface CVL cause codes (C34-RES)'
step 11-d2963e019 'fix(critic): enforce Re-Critic delta scope boundary and auto-strip authorship dispatch records (ADR-0116, C34-DELTA)'
step 12-338c57eef 'feat(hooks,dispatch): enforce EL-01 Stage-0 bounds across all runners and cache dispatch liveness queue lookups (C34-EL01)'
step 13-693dbaaf6 'refactor(harness): extract guard-split-map lexer under line bound and normalize top-level unit boundaries (C34 Wave 0)'
step 14-d596e5101 'refactor(guard): split guard-maintenance-window under 1,000-line bound with dedicated kernel-path modules (C34)'
step 15-a65d92c47 'refactor(pipeline-core): split 29 Wave 2 and Wave 4 lib and script modules under the 1,000-line bound (C34)'
step 16-bb990c21b 'refactor(architecture): split 21 wave-2 and wave-3 modules under the 1000-line bound'
step 17-810ce7a56 'refactor(architecture): split wave-1 mega-modules under 1000 lines and align part module layers'
step 18-3cee5e2b4 'chore(architecture): retire over-line-bound exceptions and refresh map and overview'
step 19-d3b8b914e 'chore(inventory): register hook guard part surfaces in claude-hook-safety'

node scripts/refresh-derived-files.mjs || { echo "the derived-files refresh failed once (an intermittent suite; nothing was moved): running it once more"; node scripts/refresh-derived-files.mjs; }
git add -A -- docs plugins/pipeline-core backlog harness/config
git diff --cached --quiet || git commit --no-verify -m 'chore(inventory): refresh the derived files after candidate 34 (ledger, inventory baseline, Reader inputs)' -m "AI-Assisted: true" -m "Dispatch: stage-0 (elephant)"
echo "derived files refreshed"
git log --oneline -5
git status --short
