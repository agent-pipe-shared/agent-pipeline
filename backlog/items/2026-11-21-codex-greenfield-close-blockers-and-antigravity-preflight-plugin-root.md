---
schema: pipeline.backlog-item.v1
id: pipeline.codex-greenfield-close-blockers-and-antigravity-preflight-plugin-root
type: defect
owner: pipeline
status: closed
created: 2026-11-21
source: "Forensic close report of a Codex greenfield run on candidate 33 (stamp ending 700f405) and Antigravity Elephant bootstrap observation on candidate 33a (2026-11-21)"
sprint: alfred
done_when: manual
closed_at: 2026-11-23
closure_repository: self
closure_commit: 24a8e6a7c75b5e60ae35ca21a04e7d1938555440
closure_evidence: plugins/pipeline-core/scripts/finish-feature.test.mjs
---

# Codex greenfield close blockers and Antigravity preflight plugin-root resolution

## Description

A four-round Codex greenfield run on candidate 33 passed all seven product verification suites and recorded a signed PO residual acceptance of Round 4's single minor finding, then hit three code defects at feature close (resolved in candidate 33b) plus one open routing observation; separately, bootstrapping Antigravity on the pipeline repository itself surfaced a `pipeline-start-preflight.mjs` plugin-root resolution defect.

## Findings and status

| # | Finding | Status |
|---|---|---|
| G1 | `finish-feature.mjs` read `state.residualAcceptance.lastAccepted` instead of the private approval store written by `approve-residual-acceptance` (`ONESHOT-CRITIC-NOT-PASSED` immediately after a valid signature). | done in 33b (`residualAcceptanceVerifiedForPacket` against the private store) |
| G2 | A post-review `criticRequired` Goldfish dispatch touching only administration/documentation paths (`docs/contracts/...`) could neither register a delta round (`FPR-DELTA-NO-CORRECTION`) nor bind an ancestor-only Critic addendum (`CLOSE-CRITIC-EVIDENCE-MISSING`). | done in 33b ([ADR-0112](../../docs/adr/0112-a-post-review-administration-or-documentation-dispatch-is-covered-by-critic-carry-forward.md), `lib/critic-dispatch-carry-read.mjs`) |
| G3 | `compileRegisteredCriticReviewLineage` marked carried findings `fixed` only on `reviewPass: true`, leaving corrected earlier-round majors `still-open` when the terminal round ended via PO residual acceptance of a minor finding. | done in 33b ([ADR-0111](../../docs/adr/0111-a-residual-accepted-critic-round-resolves-carried-findings-after-a-reviewed-code-correction.md), `lib/critic-lapsed-findings.mjs`) |
| G4 | On Codex the Critic subagent launched under `agent_type: "default"`, producing `caller-authored-fallback` instead of a native `source` return and requiring `approve-critic-acknowledgement` at rigor >= 1. | open for 34: inspect why `prepare-dispatch.mjs` / Codex Critic route selected `default` instead of `critic` / `critic-high-risk` with a native source return |
| A1 | Running `node plugins/pipeline-core/scripts/pipeline-start-preflight.mjs` from a developer repository checkout on Antigravity resolves `loadedPluginRoot` from `import.meta.url` (the repo tree) instead of the installed runner view, falsely reporting `antigravity-topology-refresh-required` with a `nextAction` pointing into the gitless runner view (`ATR-SOURCE-CANDIDATE-UNAVAILABLE`). | open for 34: resolve the installed Antigravity runner view when invoked from a checkout, and never emit `install-agy.mjs` inside a gitless runner view as `nextAction` |

## Done when

G1, G2 and G3 are shipped in candidate 33b with regression tests, and G4 and A1 are fixed with tests in candidate 34.
