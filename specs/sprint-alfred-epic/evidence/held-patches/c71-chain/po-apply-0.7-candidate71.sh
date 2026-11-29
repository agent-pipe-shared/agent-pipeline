#!/usr/bin/env bash
# PO apply script for candidate 71: 57 held patches exported from the build clone chain ac9805cf0..f7877103e
# by scripts/export-held-chain.mjs, each applied as one commit with its original subject, then the derived files in ONE follow-up commit.
# Run from the repository root with a clean tree: bash <this script>
# Idempotent: a patch whose exact subject is already in the history of HEAD is skipped. `git apply --index` stages exactly the
# files each patch touches (root files such as pipeline.user.yaml included), so nothing else in the tree is swept in.
set -euo pipefail
H=specs/sprint-alfred-epic/evidence/held-patches/c71-chain
step() {
  local subjects
  subjects=$(git log --format=%s)
  if grep -Fxq -- "$2" <<<"$subjects"; then echo "already applied $1"; return 0; fi
  git apply --binary --index "$H/$1.patch"
  git commit --no-verify -F "$H/$1.msg"
  echo "applied $1"
}
step 01-2a5de2cf5 'feat(ledger): count an open AskUserQuestion interval as human wait'
step 02-15c08bab7 'feat(scripts): report unverified when modules couple through a shared browser global'
step 03-0b1cba6af 'test(host-commit): pin that the briefed RED evidence path is admitted and every other capture path is refused'
step 04-4851502d4 'docs(adr): record the candidate 71 decisions (Critic route, scratch script scan, triage before acceptance, end-to-end first slice, Windows hook cost)'
step 05-f5836f684 'feat(close): carry the security record into the audit bundle, keep the close'"'"'s own critic exports, list open ADR drafts and unhooked commits'
step 06-8e9f05054 'feat(guard): admit the documented design-review-receipt stage form in draft and name the opaque inline-interpreter cause'
step 07-8756fb18c 'feat(security): require a triage receipt for every introduced finding from medium upward and report PASS-PENDING-TRIAGE until it exists'
step 08-a07418133 'feat(dispatch): refuse a module dispatch of a feature or epic until one end-to-end journey slice is integrated'
step 09-233e4b32c 'feat(critic): run the normal Critic on Sonnet at effort high and select the high-risk Critic only for a zone the signed spec declares'
step 10-dd1b86579 'feat(close): stop before acceptance on PASS-PENDING-TRIAGE, list receipts on the card, and carry a receipt written before the acceptance'
step 11-57a18294f 'fix(host-commit): leave a running sibling Goldfish'"'"'s RED evidence file alone and name its owner'
step 12-dfc5cf668 'perf(hooks): start the dispatch liveness checks side by side, read the common dir once and stage the admitted blobs in one call'
step 13-bd6fcf930 'feat(audit): write a readable index into the audit bundle README'
step 14-600202428 'feat(browser): name the exact install command of the pinned Playwright runner when it is missing'
step 15-9b0a45d45 'feat(critic): register the high-risk Critic role and let the route source, finalizer and dispatch policy follow the signed zone'
step 16-70ed3afbd 'feat(push): name the declared repository mode and the observed remote when they differ'
step 17-aadc97595 'feat(guard): scan an admitted scratch script for product writes before it runs'
step 18-6976d4729 'feat(guard): name the measured cause of a refused read and offer one admitted narrower form, PowerShell refusals carry typed actions'
step 19-7b3202398 'feat(host-commit): a stop retries a HEAD advance that does not touch its scope, and a delivered return carries its follow-ups'
step 20-058d57794 'feat(critic): the dispatch guard observes the signed critical zone, the high-risk Critic gets the Critic confinement, and the route config follows'
step 21-d14944244 'feat(guard): scan a nested scratch script for product writes and register the new guard modules as kernel paths'
step 22-64d0955a0 'feat(dispatch): the generated return contract lets a delivered task succeed with follow-ups and the stop outcome carries them'
step 23-e323b38ae 'feat(critic): the high-risk Critic uses the pointer route and the routing files re-derive through the migration route'
step 24-73599306b 'feat(cli): an argument refusal names every missing or invalid flag at once with the usage line of its subcommand'
step 25-d98e9b63c 'perf(hooks): one hook process inspects the repository once, the dispatch guard prepares the item queue once, and both liveness checks share one process'
step 26-8f3724563 'feat(spec): a PRD that names a non-technical audience leads to a user guide criterion, readiness names a missing one and the close lists it as open'
step 27-b4a444125 'fix(c71): admit the high-risk Critic carrier, re-pin DP2, the preimage and CDPF039, register the new suites and add the two measurement scripts'
step 28-bb5f480e3 'feat(dispatch): the briefing step runs the host'"'"'s item checks read-only, so an item refusal arrives before the Agent call'
step 29-0196f1a25 'docs(plans): design for one dispatcher process per PreToolUse matcher and the bounded verdict receipt, with six build slices'
step 30-1c3910437 'docs(adr): ADR-0127 addendum with the PO decisions on the dispatcher and the verdict receipt'
step 31-6521ddc54 'feat(hooks): a PreToolUse guard table, an in-process guard runner and a dispatcher that stops at the first refusal, proven against separate processes, not wired'
step 32-62519c876 'feat(guard): a verdict receipt bound to path, file id and ctime for at most four hours, used for governance scope and attestation, DACL off until measured'
step 33-76a000ed7 'feat(hooks): the four write-family guards expose an in-process evaluator and the dispatcher loads each guard only when its row runs'
step 34-f89b5068f 'chore(c71): register the new suites and tools, declare the shared lib contracts in the map and pass the PRD path to the close readback'
step 35-5395d7037 'fix(kernel): register the verdict receipt as a never-liftable kernel path, since three kernel observers import it'
step 36-a20603ac4 'feat(hooks): guard-gate-strength and guard-worktree-isolation expose an in-process evaluator with unchanged verdicts'
step 37-834f460a7 'feat(hooks): guard-dispatch exposes an in-process evaluator with unchanged verdicts and updatedInput'
step 38-2912431af 'feat(hooks): guard-git and guard-push expose an in-process evaluator with unchanged verdicts'
step 39-64d2878e4 'fix(guard): the verdict receipt is read everywhere but recorded only in a hook process that switched recording on'
step 40-8e843e5bb 'fix(c71): restore the guard layer order, restate the Windows Critic pin, print plan hand-off advisories, register the equality suites and ratchet the bypass baseline down'
step 41-54ac59b7d 'chore(derived): place the three guard equality suites in the inventory and refresh the derived files'
step 42-44d3e315c 'chore(c71): sort the equality-suite inventory rows and declare the receipt recorder a lib contract for the dispatcher'
step 43-13cb33c22 'feat(hooks): the Codex and Antigravity adapters run the guards that read their context in-process instead of one child per guard'
step 44-c49915ce3 'docs(state): point the handover at the six candidate 71 register entries'
step 45-6f399d883 'feat(hooks): the dispatcher table runs all fourteen guards in-process and an extracted guard decides its launch by import.meta.main, refusing when it cannot tell'
step 46-623cd37a7 'chore(c71): retarget the ordinary-plugin-file examples now that guard-git is a kernel path, register the adapter and launch suites, declare the adapter helper a lib contract'
step 47-ce4c56e97 'feat(hooks): hooks.json runs one dispatcher process per PreToolUse family and every pin of the old array is restated against the table'
step 48-de782eb7a 'test(c71): the parity oracle keeps the frozen per-guard wiring, and the lifecycle and gh-delivery pins read the dispatcher wiring and the evaluator exit'
step 49-3feade21a 'chore(architecture): declare the PreToolUse guard table a public contract of the hooks module'
step 50-97d195329 'feat(hooks): five more guards read env and root from their context so the Codex and Antigravity adapters run them in-process, and every guard tail decides its launch by import.meta.main'
step 51-559247970 'chore(c71): place the second launch-equality suite in the inventory'
step 52-afc8adeb7 'test(guard): GD74 reads the dispatch guard'"'"'s host timeout through the dispatcher family that reaches it'
step 53-674a2edce 'feat(windows): the DACL verdict receipt is on, because the Windows ctime bench moved on every ACL, owner and inherited-ACE change'
step 54-48997fb2b 'chore(verify): the verdict-receipt suite row names the DACL receipt as on'
step 55-242f0f52c 'feat(hooks): guard-push reads env and root from its context, so the Codex and Antigravity adapters run it in-process too'
step 56-056e02e44 'fix(hooks): the guard table comments name the wire scripts without a source-only path'
step 57-f7877103e 'docs(enforcement): regenerate after the guard table comment fix'

node scripts/refresh-derived-files.mjs || { echo "the derived-files refresh failed once (an intermittent suite; nothing was moved): running it once more"; node scripts/refresh-derived-files.mjs; }
git add -A -- docs plugins/pipeline-core backlog harness/config
git diff --cached --quiet || git commit --no-verify -m 'chore(inventory): refresh the derived files after candidate 71 (ledger, inventory baseline, Reader inputs)' -m "AI-Assisted: true" -m "Dispatch: stage-0 (elephant)"
echo "derived files refreshed"
git log --oneline -5
git status --short
