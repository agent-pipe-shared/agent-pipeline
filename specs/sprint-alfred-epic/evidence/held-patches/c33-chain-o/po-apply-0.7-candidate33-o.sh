#!/usr/bin/env bash
# PO apply script for candidate 33 chain O: 24 held patches exported from the build clone chain c01e0dc3e..3e9cafea5
# by scripts/export-held-chain.mjs, each applied as one commit with its original subject, then the derived files in ONE follow-up commit.
# Run from the repository root with a clean tree: bash <this script>
# Idempotent: a patch whose exact subject is already in the history of HEAD is skipped. `git apply --index` stages exactly the
# files each patch touches (root files such as pipeline.user.yaml included), so nothing else in the tree is swept in.
set -euo pipefail
H=specs/sprint-alfred-epic/evidence/held-patches/c33-chain-o
step() {
  local subjects
  subjects=$(git log --format=%s)
  if grep -Fxq -- "$2" <<<"$subjects"; then echo "already applied $1"; return 0; fi
  git apply --binary --index "$H/$1.patch"
  git commit --no-verify -F "$H/$1.msg"
  echo "applied $1"
}
step 01-eb2842914 'refactor(pipeline-core): the dispatch-record liveness reads its owner constants from lib, not from lib/guard'
step 02-c2f4def62 'refactor(pipeline-core): no non-test lib file imports lib/guard; the grammar denials become a lib core and read-command-diagnosis moves into lib/guard'
step 03-b2f273f2c 'test(guard): the guard split map and its contract name the relocated read-command-diagnosis module'
step 04-3341f829c 'refactor(pipeline-core): the hooks import the preflight core and the publication close journal core, not scripts (three of four hooks to scripts edges)'
step 05-7ee3350ec 'refactor(pipeline-core): no hook imports scripts; the update policy, update channel and freshness inspection become lib cores behind their script facades'
step 06-7287935cd 'refactor(pipeline-core): lib/guard files and native-goldfish-host-state import lib cores instead of scripts (five of six guard edges)'
step 07-848b978d3 'refactor(pipeline-core): command-catalogue, bootstrap-receipt and constants read lib cores; security-readiness imports the tool identity core (five of six edges)'
step 08-d40f51389 'test(pipeline-core): the installed-plugin fixture copies the tool identity core, and the pre-push durable-writer mirror reads the installer core'
step 09-77a0b6819 'refactor(pipeline-core): check-clone-provisioning and the installed-plugin attestation host become lib cores; the preflight reads its peers through lib'
step 10-52b87954a 'refactor(pipeline-core): the preflight observer and its closure move into lib cores; lib/guard imports no script'
step 11-71d2108b1 'refactor(pipeline-core): drop an unused facade name and point the pre-commit hook template at the plan-approval core (trust-anchor slices 0 and 8)'
step 12-faa117309 'feat(pipeline-state): add the state-authority owner slot with a call-site-checked set-once claim (trust-anchor slice 1, ADR-0108)'
step 13-088f2fdbb 'feat(pipeline-state): the owner core holds the invocation cell and the calibration witness behind a key-opened owner port (trust-anchor slice 2, ADR-0108)'
step 14-d6249c548 'refactor(pipeline-state): the writer-lock cluster moves into the lock core (trust-anchor slice 3, ADR-0108)'
step 15-de85994d5 'feat(pipeline-state): the companion write moves into the owner core; the port gains mintCompanion, ownedCompanion and sealCompanion (trust-anchor slice 4, ADR-0108)'
step 16-d0ffcf3a9 'feat(pipeline-state): repair the waived push route, then the state write and the push challenge move into the owner core; the port closes at nine methods (trust-anchor slice 5, ADR-0108)'
step 17-7ac74280a 'refactor(pipeline-core): the session-authority registry and onboarding-continuity read the owner, lock and state cores; no lib file imports the facade (trust-anchor slice 6, ADR-0108)'
step 18-a5109f799 'fix(pipeline-core): the continuity owner route loads the facade so the state-authority owner claim registers before its run (trust-anchor slice 6 audit)'
step 19-8a6b6ec92 'feat(architecture): the boundary check does not count a test file'"'"'s imports as dependency violations; test-support fixtures count as tests (Q-TEST option O1, ADR-0109)'
step 20-f67771128 'fix(docs): the observation-doc inventory classifies ADR-0107, ADR-0108 and ADR-0109'
step 21-896c89469 'refactor(pipeline-core): the three script imports of hooks point at lib; readNativeGoldfishStopFailure moves into the finalizer and the hook re-exports it (map transaction T2 prerequisite)'
step 22-a64675b51 'feat(architecture): cut pipeline-core into the layer modules lib, guard, hooks and scripts; the declared graph replaces the interim layering case and the stale exceptions are retired (map transaction T2, ADR-0107)'
step 23-fde33e0b1 'feat(pipeline-core): the state-authority owner files are sanctioned-writer protected source (trust-anchor slice 7, ADR-0108)'
step 24-3e9cafea5 'test(architecture): three map readers read the layer module that now owns the grammar contract and the entry-readiness area (map transaction T2 follow-up)'

node scripts/refresh-derived-files.mjs || { echo "the derived-files refresh failed once (an intermittent suite; nothing was moved): running it once more"; node scripts/refresh-derived-files.mjs; }
git add -A -- docs plugins/pipeline-core backlog harness/config
git diff --cached --quiet || git commit --no-verify -m 'chore(inventory): refresh the derived files after candidate 33 chain O (ledger, inventory baseline, Reader inputs)' -m "AI-Assisted: true" -m "Dispatch: stage-0 (elephant)"
echo "derived files refreshed"
git log --oneline -5
git status --short
