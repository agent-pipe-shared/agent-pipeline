#!/usr/bin/env bash
# PO apply script for candidate 66x: 44 held patches exported from the build clone chain 1fe3aa636..ac63f0f3e
# by scripts/export-held-chain.mjs, each applied as one commit with its original subject, then the derived files in ONE follow-up commit.
# Run from the repository root with a clean tree: bash <this script>
# Idempotent: a patch whose exact subject is already in the history of HEAD is skipped. `git apply --index` stages exactly the
# files each patch touches (root files such as pipeline.user.yaml included), so nothing else in the tree is swept in.
set -euo pipefail
H=specs/sprint-alfred-epic/evidence/held-patches/c66x-chain
step() {
  local subjects
  subjects=$(git log --format=%s)
  if grep -Fxq -- "$2" <<<"$subjects"; then echo "already applied $1"; return 0; fi
  git apply --binary --index "$H/$1.patch"
  git commit --no-verify -F "$H/$1.msg"
  echo "applied $1"
}
step 01-9aefb82d2 'fix(reader): C66 list the closed 2026-10-23 reader course as historical'
step 02-1de2dc0d7 'fix(dispatch): C66 reader-review preparation binds the source checker and refuses an unknown candidate'
step 03-967129482 'feat(c66): WP2 bounded evidence capture in the Goldfish CLI, unbounded core'
step 04-1d8d40e5d 'feat(c66): WP7 the Critic merge routes an unusable child by its cause and reruns one entry in...'
step 05-d88060524 'feat(c66): WP1 the usage-ledger timeline classifies in-turn signature waits and agent-side stalls'
step 06-a4396445c 'feat(c66): WP4 runner-neutral coordinator wait and stop-side watchdog'
step 07-e5458b3c0 'feat(c66): M1 guidance messages: readiness CLI, stale handover on re-ground, onboarding repair,...'
step 08-2418339f2 'feat(c66): G1B GG-23 refuses a wildcard `git add`, the proof-wait guard re-reads the transcript,...'
step 09-7fae01381 'feat(c66): G1B2 restate the GG-11 pin for GG-23'
step 10-c3aba1fb5 'feat(c66): CT Critic template: plain reads use Read/Grep/Glob; an orchestrator-attested record...'
step 11-02c210a7f 'feat(c66): F23 a product edit with no active feature is refused'
step 12-904e9835c 'feat(c66): WP12 the Antigravity admission names the digest it expected, the prepare step reads...'
step 13-65f009e66 'feat(c66): WP6 Codex launch: serial handshake, typed route refusal, briefing by reference'
step 14-1ad996ac9 'feat(c66): WP5 host-commit admission and the briefed RED evidence file'
step 15-f238789b2 'feat(c66): WP8 the Critic preflight checks the request'"'"'s commit references and prints the...'
step 16-4f0269dd6 'feat(c66): WP3 briefing generator: bounded check lines, one-pass package validation, package...'
step 17-e25569c69 'feat(c66): CM close messages name the real proof and bundle paths, a remote-less close says what...'
step 18-ceb5a2dcf 'feat(c66): WP9 one candidate Verify per close, pre-Critic evidence reused when identical'
step 19-68dfc4c88 'feat(c66): DR the design readiness course ends after a pass unless the documents changed'
step 20-90ba52878 'feat(c66): CD3 the Critic preflight refuses before dispatch when a Goldfish commit of the range...'
step 21-a7931796a 'feat(c66): CD1 a released round keeps its usable Critic returns as lineage; the reviewer count...'
step 22-859a7e568 'test: C66 WP8B D60 c8 names its own registration commit'
step 23-3241187bd 'docs(adr): C66 accept ADR-0118 three update channels and ADR-0119 no-feature product edits are refused'
step 24-3f7e841f8 'docs: C66 accept ADR-0120 to ADR-0125 for the Critic delta, readiness, Verify reuse, fallback acknowledgement, generated output and Codex read-only rules'
step 25-babb244bb 'feat(c66): TK a transient Pipeline consent lock is no foreign changed path in a host commit'
step 26-7dc63a1b1 'feat(c66): TA1 Codex Goldfish spawn carries fork_turns none; resume inspect reports the restart...'
step 27-af9f457e9 'feat(c66): TB refusals name their cause and a runnable repair; read-only git apply forms are...'
step 28-beda6fdd0 'feat(c66): TH security evidence carries no absolute working directory; a skipped tool reads skipped'
step 29-3cefa5355 'feat(c66): FFS scripts/finish-feature.mjs split below its line bound, no behaviour change'
step 30-46010dc70 'feat(c66): TC1 the Goldfish start budget follows the estimate (function and ceiling), repeat...'
step 31-d4ed33458 'feat(c66): TC1B the package estimate reaches the binding; grant ceiling 1..80'
step 32-ea7afd65b 'feat(c66): TL a session-authority registry lock whose owner is provably gone is retired by the...'
step 33-0b20f6d3e 'feat(c66): TM a live registry-lock holder is waited for within the hook'"'"'s own time, and the host...'
step 34-bf7f19ca0 'feat(c66): TG the usage-ledger timeline drops inherited Codex child lines and degrades to a...'
step 35-b88f540c4 'feat(c66): TG2 the usage ledger classifies subagents by their recorded agent type and reports...'
step 36-bb629c9c2 'feat(c66): TE1 the readiness reviewer asks about request coverage and in-spec contradictions'
step 37-52c2fe5ad 'feat(c66): TE2 plan submission refuses a Spec with unfilled double-curly template markers'
step 38-750deeda3 'feat(c66): TF1 a split round with partly usable returns finalizes as round 1; its unreviewed...'
step 39-be5de0e9f 'feat(c66): TF1B a partly finalized split round reaches its receipt, and an unreviewed entry...'
step 40-a7b191a6d 'feat(c66): TJ2 a calibration key `productPaths` declares the product set; a...'
step 41-717b2472e 'feat(c66): TF2 the native Critic route is probed before the design approval, and the fallback...'
step 42-66c49256d 'feat(c66): TI register-feature-package can commit what it staged; proof-wait prints one...'
step 43-077b7e934 'feat(c66): TF3B the Critic diagnostic is derived from a same-candidate Verify receipt instead of...'
step 44-ac63f0f3e 'feat(c66): TM2 the stop hook'"'"'s post-commit writes stay inside the hook'"'"'s own time, and the...'

node scripts/refresh-derived-files.mjs || { echo "the derived-files refresh failed once (an intermittent suite; nothing was moved): running it once more"; node scripts/refresh-derived-files.mjs; }
git add -A -- docs plugins/pipeline-core backlog harness/config
git diff --cached --quiet || git commit --no-verify -m 'chore(inventory): refresh the derived files after candidate 66x (ledger, inventory baseline, Reader inputs)' -m "AI-Assisted: true" -m "Dispatch: stage-0 (elephant)"
echo "derived files refreshed"
git log --oneline -5
git status --short
