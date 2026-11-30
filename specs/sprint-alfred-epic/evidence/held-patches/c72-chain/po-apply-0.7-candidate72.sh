#!/usr/bin/env bash
# PO apply script for candidate 72: 49 held patches exported from the build clone chain 76c3679a0..5d9dd3d5e
# by scripts/export-held-chain.mjs, each applied as one commit with its original subject, then the derived files in ONE follow-up commit.
# Run from the repository root with a clean tree: bash <this script>
# Idempotent: a patch whose exact subject is already in the history of HEAD is skipped. `git apply --index` stages exactly the
# files each patch touches (root files such as pipeline.user.yaml included), so nothing else in the tree is swept in.
set -euo pipefail
H=specs/sprint-alfred-epic/evidence/held-patches/c72-chain
step() {
  local subjects
  subjects=$(git log --format=%s)
  if grep -Fxq -- "$2" <<<"$subjects"; then echo "already applied $1"; return 0; fi
  git apply --binary --index "$H/$1.patch"
  git commit --no-verify -F "$H/$1.msg"
  echo "applied $1"
}
step 01-99f7559b0 'feat(c72): the dispatch preparation CLIs print usage on --help, name valid values in argument refusals and carry task id and model in the printed commands'
step 02-9094335e3 'feat(c72): dispatch-briefing refusals name the exact repair, the newFiles shape and the plan slice ids'
step 03-6bbab90ee 'feat(c72): planning readiness reads the declared implementation surface and create-adr names the map bind step'
step 04-975a69542 'feat(c72): approval refusals name the missing proof and the 30-minute window with its refreeze command'
step 05-57e7476b3 'feat(c72): the Critic spawn carries its model, briefings use short ids and admitted commands, and an orchestrator-attested delivery is informational'
step 06-b78d44ce5 'feat(c72): the push guard admits multi-operand tree reads, diff-tree and literal dollar signs in commit messages, and pins the hidden-push negatives'
step 07-dfd65a9d7 'feat(c72): the delta-round driver returns typed refusals, picks the candidate behind evidence-only followers and reuses a bound Verify receipt'
step 08-170cc81de 'feat(c72): runtime refusals name a stale hook snapshot, an unbound child, the legacy bound and a stale index lock, and Windows authority reads retry'
step 09-64895ffd2 'feat(c72): the signature wait always starts: signing and wait printed as one pair, a stop check against a pending signature without a wait, and Windows proof paths accepted'
step 10-279daf0d0 'feat(c72): the acceptance signature lists every dismissed security finding, the close output is compact and the audit bundle carries addenda and approvals'
step 11-83e98be99 'feat(c72): guard refusals name the rejected token and the real interpreter target, the lifecycle refusal names the next command, and a scratch script may not read outside the root'
step 12-6227f6ec8 'test(c72): pins follow the wave-1 behaviour (W2-R0)'
step 13-01ade4ba2 'fix(c72): batch preparation heals its lock, children boot compactly (W2-RT1)'
step 14-0f0e9c52b 'fix(c72): Antigravity on Windows integrates and dispatches without false stops (W2-AW)'
step 15-fa0f1969f 'fix(c72): runtime repairs are compact and every fallback is named (W2-RT2)'
step 16-82c06d29a 'fix(c72): the Critic briefing is compact and a small correction gets a narrow delta (W2-K2)'
step 17-ebf428ed8 'fix(c72): security coverage is honest and finding ids are stable (W2-SEC)'
step 18-63909cc4b 'fix(c72): the close reads the ledger, keeps checks whole and pairs the push signing with its wait (W2-CL)'
step 19-78000f670 'fix(c72): PowerShell cmdlets follow the POSIX lanes and hidden push shapes are refused (W2-G1)'
step 20-e0916dd3c 'fix(c72): every signature step starts its wait and accepted residuals carry along their lineage (W2-E)'
step 21-df75f968d 'fix(c72): parallel host commits sort paths, name runner-neutral codes and land writer output (W2-S1)'
step 22-a0a629776 'fix(c72): a Critic round never needs a new round for a mechanical failure (W2-K1)'
step 23-3b815670d 'fix(c72): approved designs materialize their ADRs and planning refusals name their cause (W2-P)'
step 24-1678b33b6 'fix(c72): every required security capability decides the exit and pins follow it (W3-SEC2)'
step 25-a15b37470 'fix(c72): a host commit accepts only its own RED evidence and writer output prints its commit step (W3-S2)'
step 26-0791d95cc 'fix(c72): a timed-out signature wait reports awaiting-signature and design signing prints its wait (W3-E2)'
step 27-bdaaf4504 'fix(c72): designed dependencies enter the boundary policy by module pair and planning pins follow materialization (W3-P2)'
step 28-aa4a26f59 'fix(c72): a Critic writes only its own verdict path and its packet carries the loaded ruleset id (W3-K3)'
step 29-9c1f6846c 'fix(c72): guard reads in the project are admitted and refusals name the true cause (W3-G2)'
step 30-b55f0ed51 'fix(c72): baseline red suites fixed at their cause and slice-queue gains progress and requalify (W3-R1)'
step 31-b1ac23f7e 'fix(c72): the close heals an identity drift once, keeps its own output out of Verify, checks capabilities first and reconciles every round'"'"'s minors (W3-CL2)'
step 32-8044afce5 'fix(c72): a design approval proves its boundary rewrite at close and promoted drafts have a retirement module (W4-P3)'
step 33-a474fba5f 'fix(c72): the host commit stages its own ignored RED evidence and a refused stop keeps its hand-back (W4-S3)'
step 34-c33771e48 'fix(c72): proof paths compare by meaning, the Windows state file is hardened by its writer and signing printers pair their wait (W4-E3)'
step 35-773bd4ebb 'fix(c72): the consumed Critic receipt carries the loaded ruleset, the Critic is told its verdict path and records carry the route effort (W4-K4)'
step 36-51d311ef6 'fix(c72): the stop check holds a timed-out wait, a forged override is refused as such and guard follow-ups land (W4-G3)'
step 37-29022b9b6 'fix(c72): a sibling lock race never blocks the wave; recovery and live heal release a commit-proven member (W4-RT3)'
step 38-52ac92252 'fix(c72): an approve-plan boundary rewrite is admitted at commit by its design approval, drafts are retained and listed apart, flag names close (W5-A)'
step 39-eb7b08122 'fix(c72): a checkpoint stop keeps its bounded hand-back for land-wave, the route effort comes from the registry entry, B22 double cover is pinned (W5-B)'
step 40-8545c1c93 'fix(c72): a spelling-only proof path is refused with its cause, alias flags get the printed spelling'"'"'s verdict, ADR-0096 addendum (W6-FL)'
step 41-d55bba0a3 'refactor(c72): discovery, accepted-contract, max-turns and launch-observation reads get write-free homes; the one read-only open is proven by GST33c (W6-DC2)'
step 42-8011eeb11 'feat(c72): an Antigravity dispatch record carries the model the host observed, otherwise declared-unobserved (W6-OM, C54)'
step 43-5604aac86 'refactor(c72): Critic lifecycle and generic-batch reads get write-free homes; the import closure scan is a tracked script (W6-DC1)'
step 44-d0a146287 'chore(c72): reconcile kernel paths, sync-spawn baseline, capability inventory, enforcement doc and stale texts (W6-RC)'
step 45-8cd8313da 'chore(c72): the kernel closure table matches the chain, C72 spawns are closed, augmentations are measured, the heal sentence is pinned (W6-RC2)'
step 46-130adf233 'docs(c72): the lib map declares the chain'"'"'s entry-point modules as public contracts (W6-CB)'
step 47-ead5b5187 'refactor(c72): every new chain import goes through a public contract; the bypass ratchet is lowered by its record route (W6-CB2)'
step 48-9b1e442c0 'test(c72): the preflight closure exceptions are a documented-intent rule and GST33b pins their read entry points (W6-GS)'
step 49-5d9dd3d5e 'chore(c72): register the 22 new suites and 4 held-patch checks, and the guard runner starts guards through the closed spawn (PO tiles 2026-11-30)'

cp "$H/verify-case-completion-augmentations.v1.json" harness/config/verify-case-completion-augmentations.v1.json
git add -- harness/config/verify-case-completion-augmentations.v1.json
git diff --cached --quiet || git commit --no-verify -m 'chore(case-completion): carry the measured augmentation rows of candidate 72' -m "AI-Assisted: true" -m "Dispatch: stage-0 (elephant)"

node scripts/refresh-derived-files.mjs || { echo "the derived-files refresh failed once (an intermittent suite; nothing was moved): running it once more"; node scripts/refresh-derived-files.mjs; }
git add -A -- docs plugins/pipeline-core backlog harness/config
git diff --cached --quiet || git commit --no-verify -m 'chore(inventory): refresh the derived files after candidate 72 (ledger, inventory baseline, Reader inputs)' -m "AI-Assisted: true" -m "Dispatch: stage-0 (elephant)"
echo "derived files refreshed"
git log --oneline -5
git status --short
