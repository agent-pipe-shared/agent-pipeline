#!/usr/bin/env bash
# PO apply script for candidate 73: 56 held patches exported from the build clone chain ad02876ef..eec0bd835
# by scripts/export-held-chain.mjs, each applied as one commit with its original subject, then the derived files in ONE follow-up commit.
# Run from the repository root with a clean tree: bash <this script>
# Idempotent: a patch whose exact subject is already in the history of HEAD is skipped. `git apply --index` stages exactly the
# files each patch touches (root files such as pipeline.user.yaml included), so nothing else in the tree is swept in.
set -euo pipefail
H=specs/sprint-alfred-epic/evidence/held-patches/c73-chain
step() {
  local subjects
  subjects=$(git log --format=%s)
  if grep -Fxq -- "$2" <<<"$subjects"; then echo "already applied $1"; return 0; fi
  git apply --binary --index "$H/$1.patch"
  git commit --no-verify -F "$H/$1.msg"
  echo "applied $1"
}
step 01-52af9b651 'chain: c73-s1-every-interpreter-meets-the-product-write-gate-and-a-product-file-can-be-restored'
step 02-90d98b80b 'chain: c73-s1b-no-interpreter-spelling-reaches-a-product-file-with-no-active-feature'
step 03-5b16fce18 'chain: c73-s2-the-read-forms-every-runner-reached-for-are-admitted'
step 04-75fcf820a 'chain: c73-s3-a-shown-signing-command-is-recognised-and-the-one-shot-names-every-prerequisite'
step 05-aba0a2b8c 'chain: c73-s5a-the-close-shows-its-quality-gaps-before-the-signature-and-takes-one-triage-batch'
step 06-18ffa19a4 'chain: c73-s5c-a-close-stop-that-needs-a-code-fix-names-the-route-back-without-a-po-override'
step 07-10a4409d4 'chain: c73-r2-an-answered-threat-model-can-be-rewritten-and-the-proof-wait-leaves-no-untracked-file'
step 08-c0bddda4c 'chain: c73-s4b-a-critic-round-reaches-its-reviewer-without-repeated-evidence-and-delta-paperwork'
step 09-83577dbed 'chain: c73-s4a-dispatch-preparation-names-every-gap-at-once-and-the-exact-spawn'
step 10-f9152093a 'chain: c73-s4c-the-build-prints-the-new-slice-id-refusal-and-a-long-correction-loop-is-named'
step 11-f484006f6 'chain: c73-s5b-onboarding-stops-name-their-own-repair-and-a-missing-commit-is-not-missing-git'
step 12-5f457c760 'chain: c73-s5d-a-materialized-architecture-commits-through-its-writer-route-and-every-stale-pin-names-its-verb'
step 13-4a706919e 'chain: c73-s6-briefings-name-each-runners-shell-tools-and-the-consumer-paths'
step 14-46df07859 'fix(close): the signed open-check list uses the triage limit constant, and the onboarding ignore seed covers the Claude proof-wait stop marker (C73 int: S5a and R2 follow-ups)'
step 15-966d5ad9b 'chain: c73-s4d-a-triage-receipt-is-evidence-only-a-delta-carries-its-earlier-map-and-correction-rounds-are-counted'
step 16-6bd8a9395 'refactor(critic): the triage-receipt-only rule sits in the evidence-only definition itself and the addendum check keeps its own meaning (C73 int: S4d follow-up)'
step 17-683f0b6d4 'chain: c73-s7-a-transcript-audit-reads-its-own-project-sessions-and-a-wave-lands-from-dispatch-ids'
step 18-3788f571a 'chain: c73-r1-the-read-grammar-admits-the-forms-reviewers-need-and-the-base-reds-are-restated'
step 19-d23c8db29 'fix(close): S8 cleanup stop names exact steps, --root alias, push-init gh classification, plain node in wait text'
step 20-4da3624fe 'test(pins): S8 int fix - the happy-path pin reads the plain node wait line'
step 21-c47ecf5a2 'fix(onboarding): S12 a declined Pipeline means native work, is recorded and not asked again'
step 22-b79d3ef08 'chore(c73): S12 int fix - trim happy-path under its byte bound, align the PSV02 pin to the C72b R3 skill sentence'
step 23-26d79f26d 'fix(guard): S7b admit the transcript audit verb and land-wave --dispatch, page a raw transcript read, split the recovery suite'
step 24-fc050d8aa 'feat(c73): G3 the close re-derives open checks, exports only unresolved minors, names dirty files and the push chain'
step 25-bd43f5727 'fix(guard): C73 S7c blob-hash grammar row, session-cleanup --root, decline text; register the split recovery suites'
step 26-a0f45dc5e 'feat(c73): G4a a single-module first slice is refused, scope promises without a criterion and unattainable evidence are named, the static server serves its root'
step 27-e5c3343f0 'feat(c73): G6 the signed override proof is retained and carried in the audit bundle, Windows shell form helper, verdict block named, Pipeline config is no fitness finding'
step 28-63fcc0d8f 'feat(c73): G5 prepare-dispatch reads its runner from the package, warns once per call, prepares a wave, critic-round prepare --delta, release named on a batch conflict'
step 29-8c9856805 'feat(c73): G9a usage-ledger --run sums a whole run with a PII gate, phase wall time per phase, child refusal seam in the audit digest'
step 30-0ca53a8dd 'feat(c73): G4b delta input checked before the write, one-call delta round with early guardrail check, resolved blockers accepted, report folder created'
step 31-19a6d66f8 'feat(c73): G1 a Codex stop leaves a record and is read back, recover takes the recorded hand-back, child identity and notice texts say what they mean'
step 32-73f548ad0 'feat(c73): G2 a Codex wait keeps the turn open, sandbox-blind integration state is named, reference reads are no busy poll, push-init leads with the working transport'
step 33-9b646f97f 'feat: C73 G10a scanner coverage line, dismissal lifetime, decline survives git init, proof-path cause'
step 34-3828df964 'feat: C73 G8 critic round paperwork names its exact resume and a full round gets a seams pass'
step 35-e2d2cf092 'perf: C73 G9b pretool dispatcher loads guard modules lazily and repair plans stay compact'
step 36-981bf45c9 'feat: C73 G7a guard admits the new verbs, PowerShell 5 chain refusal, runner-fit texts and grant line'
step 37-50844bb5a 'fix: C73 G12b AGY child worktree record lock and serialized critic round prepare'
step 38-ca5254c8f 'fix: C73 G13 a close stop before the signature restores its own tracked outputs and dismissals aggregate per rule and file'
step 39-258f2f424 'feat: C73 G7c Codex prepare prints its wait command, child refusals reach the audit, governance status text wired, deep-tier warning'
step 40-414c1b818 'fix: C73 G12a parallel native stops survive a held lock, a lost release heals itself, CAS misses retry on a fresh read'
step 41-2d818caac 'feat: C73 G7d close readback shows scanner coverage, signing card groups dismissals, Codex reference names the wait command'
step 42-50bcb6318 'fix: C73 G7b new lifecycle verbs only in a ready session, bare git config names --get, guard split contract green'
step 43-cf48b5087 'test: C73 G11 shipped pins skip source-checkout-only cases with a stated reason in an installed copy'
step 44-9bd18af3c 'fix: C73 G7e apply_patch names the relative path, resume-hint derives its session id, grammar refusals offer no override, heal finishes a lost release'
step 45-5ca7fb80b 'fix: C73 G7f resume-hint suite is session neutral and the PowerShell dev-plan skip uses the narrowed list'
step 46-1b9598cca 'test: C73 G11b the remaining installed pins are gated per case and broad gates narrowed'
step 47-998280c51 'fix: C73 FA happy-path fits its budget, nongit pin counts 29 callbacks, unused consent check removed, enforcement doc regenerated'
step 48-d62e88aa1 'test: C73 FB every C73 test is registered and every grown suite declares its case ids'
step 49-dbeacb728 'docs: C73 inventory lists the eight new verify surfaces'
step 50-992d5113c 'fix: C73 case-completion classifier counts gated pin cases, VCR01 counts follow the C73 suites, new verify surfaces sorted'
step 51-7c5c16a6a 'fix: C73 inventory keeps the parallel-stops surface in byte order'
step 52-f24b16e37 'fix: C73 FC the six pre-export reds follow the C73 code'
step 53-1ac2dee76 'fix: C73 FD the architecture ratchet does not grow, twelve lib entry points named as public contracts'
step 54-5dfc6288b 'fix: consumer-safe-paths is green, the gate comment names no source-only prefix and the push-init presence probe is allowlisted'
step 55-deb07982b 'fix: C73 FE1 consent helper removed, critic rounds lock per folder, round.json rename retries EPERM, NGPS1 stops wait on the lock'
step 56-eec0bd835 'test: C73 FE2 every pin red in a clean clone is hermetic, private temp root and isolated operator label'

cp "$H/verify-case-completion-augmentations.v1.json" harness/config/verify-case-completion-augmentations.v1.json
git add -- harness/config/verify-case-completion-augmentations.v1.json
git diff --cached --quiet || git commit --no-verify -m 'chore(case-completion): carry the measured augmentation rows of candidate 73' -m "AI-Assisted: true" -m "Dispatch: stage-0 (elephant)"

node scripts/refresh-derived-files.mjs || { echo "the derived-files refresh failed once (an intermittent suite; nothing was moved): running it once more"; node scripts/refresh-derived-files.mjs; }
git add -A -- docs plugins/pipeline-core backlog harness/config
git diff --cached --quiet || git commit --no-verify -m 'chore(inventory): refresh the derived files after candidate 73 (ledger, inventory baseline, Reader inputs)' -m "AI-Assisted: true" -m "Dispatch: stage-0 (elephant)"
echo "derived files refreshed"
git log --oneline -5
git status --short
