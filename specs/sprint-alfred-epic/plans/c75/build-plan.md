# C75 build plan (2026-12-02)

Scope: every item the PO decided on 2026-12-02 (intake sections H and I) plus the open GW/FV rows. Base: the C75 chain tip in clone
`scratch/clones/c75b` (9 exported commits plus the unexported GW-17 commits `55a834ee6`, `7943696a9`, `1c3714c82`). Every package is
built in its own clone from that tip (clone-slice route), by a pipeline-core Goldfish from `templates/prompts/goldfish-task.md` with the
tool-layer `model` parameter, unless marked Elephant (small text fixes). Packages with disjoint write scopes run in parallel; the merge
order below is the chain order. Nothing is "done" before apply, Full Verify, CI and PO acceptance.

| WP | Items | Main write scope | Tier | Wave |
|---|---|---|---|---|
| A | GW-17 rework: onboarding driver stops (outcome not ready) while a required scanner is open; `cap.sca` only with package sources (file-based `repo.hasPackageSources` in `capabilityPlanFacts` and in the scan when osv did not run, from the SBOM lockfile/manifest names); measure and settle the plan-gate refusal's test fallout under a private HOME | `scripts/onboarding-init.mjs`, `scripts/security-scan*.mjs`, `lib/sbom-close.mjs` (export only), fixtures | deep | 1 |
| B | R-1 Critic shard retry: `attempt: 2` replaces attempt 1 in the merge, discarded attempt kept in evidence; runner-aware repairs; release after an aborted full round; `--confirm-full-round` route | `scripts/critic-split-merge.mjs`, critic-round / session-critic finalization, `scripts/prepare-dispatch*.mjs` | deep | 1 |
| C | R-2 observed model from Antigravity transcripts into the Critic lineage, drift warning; R-3 Antigravity brain discovery in `usage-ledger --run`; R-22 Codex session classification, `fullVerify` field wording | `scripts/usage-ledger*.mjs`, `scripts/runner-transcript-recovery.mjs`, critic lineage writer | deep | 1 |
| D | R-4 signature card names the command's validity; proof wait stops after one timeout with one sentence on how to go on; GW-14 apostrophe edge as a typed notice | `lib/signed-proof-wait.mjs`, signing card renderer | implementor | 1 |
| E | Guard grammar: T-GREP admit, T-PY refuse inline interpreters everywhere with the route, T-PUSHB precise push detection, R-6 admitted design-phase preview forms, R-12/R-20 read refusal texts, GW-11 dev-plan lane text, GW-9 hard stop for a Claude win32 session without Bash | `lib/guard/*`, `hooks/*` | deep | 2 (guard suite alone) |
| F | R-8 materialize-architecture commits its output through the pipeline-owned route; R-9 Critic lineage/evidence accepted by `commit-pipeline-owned` | `scripts/commit-pipeline-owned.mjs`, materialization writer | implementor | 2 |
| G | GW-12 `submit-plan` refuses without a current design-review receipt; T-D1 serial-depth approval kind (chat, bound to plan and depth); R-19 early thin app shell in the slice plan; R-23 one serial-depth definition | `scripts/pipeline-state-*.mjs`, `lib/module-slice-proposal*`, `scripts/slice-queue.mjs` | deep | 2 |
| H | T-LAT receipt fact `onboarding-readiness` (15 min; ADR-0127 addendum amended), hook-bench before/after | `lib/verdict-receipt.mjs`, `lib/guard/lifecycle-gate.mjs`, ADR-0127 | deep | 3 (after E) |
| I | T-S7: number the draft ADR, build derived wave status per its three conditions | `lib/native-goldfish-host-state-part-2.mjs`, queue projection, ADR | deep | 3 |
| J | Onboarding: T-C9 consent names prepare and the host-commit wait; R-14 author prefill from git config (confirmed); R-5 model-role-bootstrap never reads stdin without a TTY; R-21 empty-repo order (`NO-COMMIT-YET`, `EROFS`); R-16 browser capability in the start check and a named open acceptance item | `lib/onboarding-consent-scope.mjs`, `scripts/model-role-bootstrap.mjs`, preflight, acceptance writer | implementor | 2 |
| K | Security: R-13 batch triage (one call, per-finding reason, same receipts); FV-7 per-value gitleaks ignore entries computed by the adapter | `scripts/security-triage*`, gitleaks adapter, `.gitleaksignore` | implementor | 1 |
| L | Smaller items: R-7 placeholder rule ignores real HTML tags; R-10 per-test timeout in the verify proposal and briefing; R-11 hint texts (`DBG-*`, `SCF-REQUEST-PLACEHOLDER`, `BEP-FALLBACK-UNUSED`); R-15 fitness 9/10 `not-applicable` in a greenfield; R-18 unconfirmed boundary edges as a named open item; T-AG8 Pipeline-written specs files owned; T-B27 dispatch gate refuses a plugin-view mismatch; R-17 Codex pending record saved atomically and resolved on resume; R-20 SSH identity as a named push parameter | spread; split further when cut | implementor | 2-3 |

Waves: 1 = A, B, C, D, K in parallel (disjoint scopes); 2 = E alone for the guard suite, then F, G, J, L; 3 = H after E (both touch the lifecycle gate), I.
After each wave: rebase onto the chain, affected run under `run-list` (private HOME), `post-sitting-checks`, export, rehearse.
Open, not in this plan: T-RED and T-C28 (detail on the build PC), the Claude greenfield report (tonight).
