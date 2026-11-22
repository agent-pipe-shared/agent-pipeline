# Sprint Alfred (`0.7.0`) Pre-Release Backlog Triage & Closure Inventory

- **Date:** 2026-11-22 (at Candidate 37 `3cda1dab4`)
- **Purpose:** Pre-classified closure and re-triage manifest for all **`284` non-deferred `status: open` items** currently carrying `sprint: alfred` in `backlog/index.json`. Kept as a read-only plan document while Greenfield Round 8 runs so derived baselines (`backlog/index.json`, `docs/product-capability-inventory.json`) do not conflict with incoming candidate chains; execute in one batch immediately at `0.7.0` code freeze.

## 1. Executive Summary (`284` Open `sprint: alfred` Items)

| Bucket | Count | Release-Freeze Action |
|---|---:|---|
| **A. Technically Delivered in `0.7.0` (Candidates 1–37)** | **`222`** | Set `status: closed` with verified 40-hex `closure_commit` + tracked `closure_evidence` and run `reconcile-backlog-ledger.mjs --activate`. |
| **B. Already Designated Post-`0.7.0` (`0.7.1` / `0.8.0` / PO tile "after 0.7.0")** | **`42`** | Move `sprint: alfred` -> `sprint: batman` (or add `Decision: deferred — post-0.7.0`) at freeze. |
| **C. Remaining Open Items Requiring PO Triage Decision** | **`20`** | Present as compact PO triage decision before `0.7.0` freeze (defer to `0.7.1`/`batman` vs. close umbrella items whose sub-items shipped). |

---

## 2. Bucket C — Remaining `20` Items Requiring PO Triage Before Freeze

| # | Created | Type | Release Field | Item Slug | Title |
|---:|---|---|---|---|---|
| 1 | `2026-10-29` | `workflow-improvement` | `0.7.0` | `a-dispatched-agent-cannot-delete-its-own-scratch-files` | A dispatched agent cannot delete its own scratch files |
| 2 | `2026-11-11` | `workflow-improvement` | `-` | `a-follow-up-epic-cannot-extend-the-closed-architecture-design` | A follow-up epic cannot add modules to the architecture design a closed epic materialized |
| 3 | `2026-11-11` | `workflow-improvement` | `-` | `audit-pack-does-not-carry-the-sbom` | The portable audit pack does not carry the SBOM record |
| 4 | `2026-11-09` | `defect` | `-` | `candidate-22-open-follow-ups` | Candidate 22: what was built only partly, what was not built, and what the next greenfield must recheck |
| 5 | `2026-11-09` | `defect` | `-` | `codex-greenfield-report-findings` | Findings of the Codex greenfield forensic report (build 20261109080736.4b9add3) |
| 6 | `2026-11-14` | `defect` | `-` | `concurrent-stop-terminal-release-livelock-under-load` | Two concurrent stops can invalidate each other's terminal release until the budget ends |
| 7 | `2026-11-14` | `workflow-improvement` | `-` | `dispatch-checks-run-outside-the-consumer-verify-command` | Dispatch checks run per item but outside the consumer's own verify command |
| 8 | `2026-10-09` | `defect` | `-` | `empty-trust-anchors-admit-any-self-made-key-at-the-design-approval-boundary` | Empty trust anchors admit any self-made key at the design-approval boundary |
| 9 | `2026-10-26` | `workflow-improvement` | `-` | `held-kernel-patch-dispatches-do-not-fit-the-implementor-cap` | Held-kernel-patch dispatches do not fit the implementor cap |
| 10 | `2026-11-10` | `workflow-improvement` | `-` | `measure-elephant-admin-load-next-round` | Measure the Elephant's administrative load in the next greenfield round |
| 11 | `2026-11-21` | `workflow-improvement` | `-` | `no-command-rotates-the-po-trust-anchor` | No command rotates the PO trust anchor once one is registered |
| 12 | `2026-10-27` | `workflow-improvement` | `-` | `p0-p1-findings-round-3-toolbox-and-glossover` | P0 and P1 consumer findings, round 3 (D31-D52 and PF-82..PF-86) |
| 13 | `2026-10-17` | `defect` | `-` | `po-human-approval-rethrow-has-no-consumer-pin` | The rethrow in po-human-approval.mjs has no consumer-level pin |
| 14 | `2026-10-09` | `workflow-improvement` | `-` | `restricted-governance-put-re-hardens-the-root-on-every-write` | Restricted governance put re-hardens the root on every write |
| 15 | `2026-11-11` | `workflow-improvement` | `-` | `sbom-readers-for-more-lockfile-formats-and-dependency-edges` | SBOM readers for more lockfile formats, and dependency edges |
| 16 | `2026-11-13` | `defect` | `-` | `scaffold-map-inventory-stays-design-pending-after-materialization` | The scaffold map inventory stays design-pending after materialization |
| 17 | `2026-10-29` | `workflow-improvement` | `0.7.0` | `scan-exception-commits-spend-the-critic-correction-budget` | A scan-exception commit counts as a Critic correction commit and can exhaust the course budget |
| 18 | `2026-10-17` | `workflow-improvement` | `-` | `signing-stamp-is-provenance-not-authentication` | The in-assembly signing stamp and cache key are integrity, not authentication |
| 19 | `2026-10-21` | `defect` | `-` | `stale-plan-invalidation-reopens-the-authority-edit-lock` | A stale plan invalidation reopens the authority edit lock |
| 20 | `2026-10-18` | `defect` | `-` | `test-fixtures-inside-the-checkout-write-the-real-repository` | Test fixtures inside the checkout write the real repository's state, private state and Git config |

---

## 3. Bucket B — `42` Items Already Marked Post-`0.7.0`

| # | Created | Type | Basis | Item Slug |
|---:|---|---|---|---|
| 1 | `2026-10-31` | `defect` | frontmatter release: 0.7.1 | `a-second-diagnostic-for-one-candidate-makes-the-lineage-unregistrable` |
| 2 | `2026-11-10` | `workflow-improvement` | PO decision in item body: after 0.7.0 | `adr-from-spec-decisions-after-0-7-0` |
| 3 | `2026-11-01` | `workflow-improvement` | frontmatter release: 0.7.1 | `agents-cannot-rerun-or-watch-a-ci-run` |
| 4 | `2026-11-10` | `workflow-improvement` | PO decision in item body: after 0.7.0 | `authorship-and-test-first-are-only-self-attested` |
| 5 | `2026-10-08` | `workflow-improvement` | PO decision in item body: after 0.7.0 | `auto-install-pre-push-hook-with-the-plugin` |
| 6 | `2026-10-31` | `workflow-improvement` | frontmatter release: 0.7.1 | `automate-critic-course-and-gate-registrations` |
| 7 | `2026-10-30` | `workflow-improvement` | frontmatter release: 0.7.1 | `candidate11-follow-ups` |
| 8 | `2026-11-09` | `defect` | PO decision in item body: after 0.7.0 | `close-feature-refused-in-a-catalogue-project` |
| 9 | `2026-10-17` | `defect` | PO decision in item body: after 0.7.0 | `commit-bound-signature-refuses-pipeline-source-paths` |
| 10 | `2026-10-29` | `workflow-improvement` | frontmatter release: 0.7.1 | `consumer-defined-scanner-exceptions-need-a-po-approved-route` |
| 11 | `2026-11-01` | `defect` | frontmatter release: 0.7.1 | `continuity-close-route-needs-an-owning-context-no-cli-provides` |
| 12 | `2026-10-31` | `defect` | frontmatter release: 0.7.1 | `delta-candidate-choice-and-transport-test-disagree-on-reconcile-commits` |
| 13 | `2026-11-10` | `workflow-improvement` | PO decision in item body: after 0.7.0 | `design-addendum-for-a-single-value` |
| 14 | `2026-11-10` | `workflow-improvement` | PO decision in item body: after 0.7.0 | `device-test-result-in-the-repository-after-0-7-0` |
| 15 | `2026-10-30` | `defect` | frontmatter release: 0.7.1 | `expired-critic-packet-holds-the-round-slot` |
| 16 | `2026-11-01` | `defect` | frontmatter release: 0.7.1 | `feature-close-audit-has-no-policy-pack-for-a-consumer` |
| 17 | `2026-10-30` | `defect` | frontmatter release: 0.7.1 | `goldfish-stop-leaves-registry-drift-and-blocks-parallel-dispatch` |
| 18 | `2026-10-30` | `defect` | frontmatter release: 0.7.1 | `handover-size-guard-omits-the-extraction-acknowledgment` |
| 19 | `2026-10-17` | `defect` | PO decision in item body: after 0.7.0 | `interruption-receipts-adapter-tripwire-reaches-a-json-schema` |
| 20 | `2026-10-03` | `defect` | PO decision in item body: after 0.7.0 | `lifecycle-coordination-commands-refused-as-implementation-writes` |
| 21 | `2026-10-08` | `workflow-improvement` | PO decision in item body: after 0.7.0 | `machine-wide-key-directory-resolution` |
| 22 | `2026-11-01` | `workflow-improvement` | frontmatter release: 0.7.1 | `negated-rg-glob-filter-is-refused-by-the-read-grammar` |
| 23 | `2026-11-01` | `defect` | frontmatter release: 0.7.1 | `no-verb-sets-the-package-candidate-or-registers-the-verify-evidence` |
| 24 | `2026-10-29` | `workflow-improvement` | frontmatter release: 0.7.1 | `osv-findings-have-no-reviewed-waiver-route` |
| 25 | `2026-10-04` | `defect` | PO decision in item body: after 0.7.0 | `parallel-work-in-one-checkout-is-unsafe` |
| 26 | `2026-11-10` | `workflow-improvement` | PO decision in item body: after 0.7.0 | `personal-routing-override` |
| 27 | `2026-10-26` | `workflow-improvement` | frontmatter release: 0.7.1 | `po-key-directory-fills-up-with-signing-artifacts` |
| 28 | `2026-10-27` | `workflow-improvement` | frontmatter release: 0.8.0 | `po-standing-directions-must-be-enforced-not-remembered` |
| 29 | `2026-10-30` | `defect` | frontmatter release: 0.7.1 | `pre-existing-reds-hide-new-cases` |
| 30 | `2026-10-31` | `workflow-improvement` | frontmatter release: 0.7.1 | `push-gate-has-no-lighter-lane-for-a-staging-destination` |
| 31 | `2026-10-30` | `defect` | frontmatter release: 0.7.1 | `push-init-names-the-wrong-verify-producer-mode` |
| 32 | `2026-11-10` | `workflow-improvement` | PO decision in item body: after 0.7.0 | `queue-parallel-dispatch-starts` |
| 33 | `2026-11-10` | `workflow-improvement` | PO decision in item body: after 0.7.0 | `read-allowlist-for-neighbour-folders` |
| 34 | `2026-10-31` | `defect` | frontmatter release: 0.7.1 | `registrar-and-verify-read-crlf-checkout-bytes` |
| 35 | `2026-10-31` | `defect` | frontmatter release: 0.7.1 | `residual-acceptance-cannot-close-an-uncorrectable-major` |
| 36 | `2026-10-31` | `defect` | frontmatter release: 0.7.1 | `residual-acceptance-expires-after-the-signature-window` |
| 37 | `2026-11-10` | `workflow-improvement` | PO decision in item body: after 0.7.0 | `residual-acceptance-has-no-printed-ceremony` |
| 38 | `2026-10-30` | `defect` | frontmatter release: 0.7.1 | `residual-acceptance-route-is-not-named-at-the-push-gate` |
| 39 | `2026-10-08` | `workflow-improvement` | PO decision in item body: after 0.7.0 | `signing-toolchain-readiness` |
| 40 | `2026-11-10` | `workflow-improvement` | PO decision in item body: after 0.7.0 | `stop-nudge-after-refused-push` |
| 41 | `2026-10-08` | `workflow-improvement` | PO decision in item body: after 0.7.0 | `typed-plugin-update-next-action` |
| 42 | `2026-10-31` | `defect` | frontmatter release: 0.7.1 | `unregistered-critic-rounds-have-no-repair-route` |

---

## 4. Bucket A — `222` Delivered `0.7.0` Items Ready for Ledger Closure at Freeze

| # | Item Slug | Verified `closure_commit` | Verified `closure_evidence` |
|---:|---|---|---|
| 1 | `a-briefing-package-cannot-carry-an-effort-escalation` | `bdb11450cdd510cdffe9b1ca23d5cfa993a8b536` | `plugins/pipeline-core/scripts/dispatch-briefing.test.mjs` |
| 2 | `a-budget-checkpoint-is-resumed-with-a-grant-not-redispatched` | `7ad12eb2a2a735229fa06e2d9638bd7182a95f94` | `plugins/pipeline-core/hooks/guard-dispatch-budget-checkpoint.test.mjs` |
| 3 | `a-large-tracked-inventory-reads-as-git-identity-unavailable-in-the-security-scan` | `cd5d5e591f2c90c6e7d742e0949db064a4e325a2` | `specs/sprint-alfred-epic/evidence/delivery-status-current.md` |
| 4 | `a-new-item-course-is-refused-with-cac-registration-invalid-and-no-reason` | `8f606e3629d92c4ff8e0e1625b28a6efd13a244c` | `plugins/pipeline-core/lib/critic-course-admission.test.mjs` |
| 5 | `a-one-off-guard-warning-disarms-an-armed-override` | `c206f3370902e9549c5a3ec624688b14d05b415b` | `specs/sprint-alfred-epic/evidence/delivery-status-current.md` |
| 6 | `a-read-only-probe-can-dump-the-process-environment-into-a-transcript` | `3901ebee4e6663530761146768f186066600022f` | `plugins/pipeline-core/lib/pins/a-read-only-probe-can-dump-the-process-environment-into-a-transcript.test.mjs` |
| 7 | `a-residual-acceptance-never-reaches-critic-bound-verify` | `8206f861412a2e1ba233570d795ff2faf4082602` | `plugins/pipeline-core/lib/pins/critic-course-consumer-chain-walk.test.mjs` |
| 8 | `a-runner-switch-mid-flight-has-no-sanctioned-route` | `66cc41df5fdb0f13841a2145098738d244bb7300` | `plugins/pipeline-core/scripts/runner-switch.mjs` |
| 9 | `a-signature-command-is-handed-over-without-saying-what-it-approves` | `8f606e3629d92c4ff8e0e1625b28a6efd13a244c` | `plugins/pipeline-core/lib/critical-action-approval-card.test.mjs` |
| 10 | `a-stop-failure-diagnostic-makes-the-native-goldfish-inventory-unreadable` | `bdb11450cdd510cdffe9b1ca23d5cfa993a8b536` | `plugins/pipeline-core/scripts/dispatch-briefing.test.mjs` |
| 11 | `abandoned-generic-batch-lock-has-no-sanctioned-recovery-verb` | `77af545826b850d3729381628589f0f6ec36e7b9` | `plugins/pipeline-core/lib/critic-generic-batch.test.mjs` |
| 12 | `admit-refuses-on-a-held-packet-it-would-resume` | `66cc41df5fdb0f13841a2145098738d244bb7300` | `plugins/pipeline-core/scripts/session-critic-finalizer.test.mjs` |
| 13 | `advertised-git-to-head-pipeline-is-refused` | `751a94f18df858859216f05efd631dc7adb2c9e5` | `plugins/pipeline-core/lib/pins/advertised-git-to-head-pipeline-is-refused.test.mjs` |
| 14 | `advisor-provenance-ancestor-check-fails-on-any-sibling-write` | `d11a0b2665159186bdd71c2f96a689d262afc084` | `plugins/pipeline-core/lib/pins/advisor-provenance-ancestor-check-fails-on-any-sibling-write.test.mjs` |
| 15 | `agent-dispatch-leaves-a-dead-registry-lock-that-blocks-the-next-dispatch` | `bbc5cbe220a15c1f0c1d6ad577ca7ffff0e1b3ce` | `plugins/pipeline-core/lib/dispatch-record-liveness.mjs` |
| 16 | `agent-dispatch-pretooluse-step-takes-minutes-in-a-consumer` | `3cb138f8e8c34ab161d433f0d4aed6fd445e8c27` | `plugins/pipeline-core/hooks/guard-dispatch.test.mjs` |
| 17 | `agent-obligations-recommends-a-commit-spelling-guard-push-refuses` | `afe6b7f61ef8bc92442490169bac5a8e78e2ab49` | `specs/sprint-alfred-epic/evidence/delivery-status-current.md` |
| 18 | `agent-obligations-says-no-and-and-while-the-guard-admits-six-segments` | `8c9597e042f8880b63234d2ca7ba839cdcb255cd` | `plugins/pipeline-core/lib/pins/agent-obligations-says-no-and-and-while-the-guard-admits-six-segments.test.mjs` |
| 19 | `agy-driver-dispatch-and-design-routes-incomplete` | `406d62276c45ea23738551f24b2110a73a91af19` | `plugins/pipeline-core/lib/pins/agy-driver-dispatch-and-design-routes-incomplete.test.mjs` |
| 20 | `agy-imported-plugin-snapshot-shadows-registered-plugin` | `99e0fba9516f362a4bbcdfbe17a6c56313875467` | `plugins/pipeline-core/lib/pins/agy-imported-plugin-snapshot-shadows-registered-plugin.test.mjs` |
| 21 | `antigravity-1-2-13-blocks-managed-refresh` | `0b1fc7699f5d677693756759acf1e7d342667135` | `plugins/pipeline-core/lib/antigravity-topology-refresh-host.test.mjs` |
| 22 | `antigravity-greenfield-findings-for-candidate-34` | `b805574964132a35148068e1d85220e44f769e3b` | `specs/sprint-alfred-epic/plans/candidate-34-plan-2026-11-21.md` |
| 23 | `antigravity-routes-name-gemini-3-models` | `ef471b03f5115e9cf6317bce3e3f0fd73534402c` | `plugins/pipeline-core/lib/model-role-v3-baseline.mjs` |
| 24 | `approval-bound-design-package-lives-in-an-ignored-directory` | `bcdad04c3d1f019a24400c6143983d8392124cf6` | `plugins/pipeline-core/lib/pins/approval-bound-design-package-lives-in-an-ignored-directory.test.mjs` |
| 25 | `approval-verification-demands-head-equals-candidate` | `a62566df6ba68ad04d13e7cac716352a1191d0cf` | `plugins/pipeline-core/lib/pins/approval-verification-demands-head-equals-candidate.test.mjs` |
| 26 | `approved-lifecycle-state-refuses-its-own-recovery-and-backlog-writes` | `3cb138f8e8c34ab161d433f0d4aed6fd445e8c27` | `plugins/pipeline-core/lib/pins/approved-lifecycle-state-refuses-its-own-recovery-and-backlog-writes.test.mjs` |
| 27 | `architecture-map-currency-is-checked-only-at-git-push` | `837dfc353f26c4f5e0f7531bf79bd0f8c2f1f6ec` | `plugins/pipeline-core/lib/architecture-entry-readiness.mjs` |
| 28 | `audit-trail-keeps-raw-dispatch-evidence-and-orchestrator-attested-integrations` | `48ca10b0a660d9263321de47d110d62b40ef2fc3` | `plugins/pipeline-core/scripts/audit-bundle.mjs` |
| 29 | `bootstrap-should-refresh-hooks-when-the-plugin-updated` | `46dfa533a3683e1d5cba9d01ded851e0ece0d160` | `plugins/pipeline-core/lib/pins/bootstrap-should-refresh-hooks-when-the-plugin-updated.test.mjs` |
| 30 | `bounded-reader-terminal-binding` | `9b915ddd19d9d0ffc9467884fae94ea1c8729f09` | `plugins/pipeline-core/lib/pins/bounded-reader-terminal-binding.test.mjs` |
| 31 | `briefing-dispatch-needs-hand-retyping` | `134612be2a4b2179ca84e3e0f0c5cde95b2f8687` | `plugins/pipeline-core/lib/briefing-file-reference.mjs` |
| 32 | `briefing-generator-is-not-a-product-capability` | `95837d2bc6adafcccce5a8b1b1ffe6c2511b85ec` | `plugins/pipeline-core/lib/dispatch-briefing-build.mjs` |
| 33 | `brownfield-architecture-deferral-blocks-implementation-entry` | `837dfc353f26c4f5e0f7531bf79bd0f8c2f1f6ec` | `plugins/pipeline-core/lib/architecture-entry-readiness.mjs` |
| 34 | `brownfield-architecture-gate-never-passes` | `837dfc353f26c4f5e0f7531bf79bd0f8c2f1f6ec` | `plugins/pipeline-core/lib/architecture-entry-readiness.mjs` |
| 35 | `brownfield-implementation-entry-demands-a-greenfield-design-block` | `4782553f21708ac01355ef76ebb6ca7bb6861efe` | `plugins/pipeline-core/lib/pins/brownfield-implementation-entry-demands-a-greenfield-design-block.test.mjs` |
| 36 | `budget-checkpoint-fires-below-the-briefed-cap` | `88afb9b948f5d2b2d86cb5085f6748694787f1bf` | `plugins/pipeline-core/lib/pins/budget-checkpoint-fires-below-the-briefed-cap.test.mjs` |
| 37 | `budget-exhaustion-is-a-checkpoint-the-elephant-answers-not-a-failed-stop` | `7ad12eb2a2a735229fa06e2d9638bd7182a95f94` | `plugins/pipeline-core/hooks/guard-dispatch-budget-checkpoint.test.mjs` |
| 38 | `capability-inventory-checker-is-red-at-head` | `5cc6b70066970d2b577a90b5c72f92d5ebf85602` | `plugins/pipeline-core/lib/pins/capability-inventory-checker-is-red-at-head.test.mjs` |
| 39 | `claude-design-readiness-cannot-start-on-windows` | `13a0dbc1ea647fcf8a20c48dbdd465934b589ec2` | `plugins/pipeline-core/lib/pins/claude-design-readiness-cannot-start-on-windows.test.mjs` |
| 40 | `claude-greenfield-seeds-unselected-codex-targets` | `b6ef48160618d5fbc2c3452f3ee6bcd7b9315f9e` | `plugins/pipeline-core/lib/pins/claude-greenfield-seeds-unselected-codex-targets.test.mjs` |
| 41 | `claude-session-start-emits-codex-transcript-recovery-hint` | `c52fbaeb2d5776a0ac61efaa2d95cef34f58a0e6` | `plugins/pipeline-core/lib/pins/claude-session-start-emits-codex-transcript-recovery-hint.test.mjs` |
| 42 | `claude-windows-greenfield-lifecycle-not-walkable` | `43e524ea60eb3a6ac581c98eb69321c64d1efa41` | `plugins/pipeline-core/lib/pins/claude-windows-greenfield-lifecycle-not-walkable.test.mjs` |
| 43 | `claude-windows-guard-refuses-every-in-repo-read` | `8805878f866c16e64548836460e10fcf23ee1ef5` | `plugins/pipeline-core/lib/pins/claude-windows-guard-refuses-every-in-repo-read.test.mjs` |
| 44 | `close-addendum-ignores-residual-acceptance-and-course-chain` | `8206f861412a2e1ba233570d795ff2faf4082602` | `plugins/pipeline-core/lib/pins/critic-course-consumer-chain-walk.test.mjs` |
| 45 | `close-feature-unreachable-without-result-authority` | `f2e3163c3f4c876f328c3d15d87a0f14fdca3d02` | `plugins/pipeline-core/scripts/close-coordinator.test.mjs` |
| 46 | `close-gate-rejects-critic-evidence-for-attested-records` | `8206f861412a2e1ba233570d795ff2faf4082602` | `plugins/pipeline-core/lib/pins/critic-course-consumer-chain-walk.test.mjs` |
| 47 | `codex-advisor-evidence-fails-after-host-update` | `b516d38cae913c9c760d80917a87c1953163e885` | `plugins/pipeline-core/lib/pins/codex-advisor-evidence-fails-after-host-update.test.mjs` |
| 48 | `codex-design-readiness-child-rejects-valid-review` | `be3a832191fd2c91606db103ac27a1b07b333158` | `plugins/pipeline-core/lib/pins/codex-design-readiness-child-rejects-valid-review.test.mjs` |
| 49 | `codex-greenfield-close-blockers-and-antigravity-preflight-plugin-root` | `24a8e6a7c75b5e60ae35ca21a04e7d1938555440` | `plugins/pipeline-core/scripts/finish-feature.test.mjs` |
| 50 | `codex-own-session-audit-export-missing` | `62dfc76b5090a29ed611db1dcfc60315ed499307` | `plugins/pipeline-core/lib/pins/codex-own-session-audit-export-missing.test.mjs` |
| 51 | `codex-signed-candidate-worktree-admission` | `2d7f4bd3caf7b9511171fd83b2f50365e5d15481` | `specs/sprint-alfred-epic/evidence/delivery-status-current.md` |
| 52 | `codex-wsl-required-advisor-has-no-completable-route` | `8f1d38376e72e27c12c0adffe711bc5799b90def` | `plugins/pipeline-core/lib/pins/codex-wsl-required-advisor-has-no-completable-route.test.mjs` |
| 53 | `commit-grammar-hint-still-requires-scratch-message-file` | `29c83b29b8313e0d3945b86090fb03cd1010df68` | `plugins/pipeline-core/lib/pins/commit-grammar-hint-still-requires-scratch-message-file.test.mjs` |
| 54 | `commit-producer-path-order-failures-count-against-the-tool-cap` | `8db1f0193101997f89b0f4666106dd30ae9401c7` | `specs/sprint-alfred-epic/evidence/delivery-status-current.md` |
| 55 | `completion-fd-suites-cannot-run-as-single-files` | `e72521d25651c73665055562786ccdd4244e52ee` | `plugins/pipeline-core/lib/pins/completion-fd-suites-cannot-run-as-single-files.test.mjs` |
| 56 | `concurrent-session-warning-never-fires-on-native-windows` | `853af051d4a9b3e16d377b71817237a301ac25d4` | `plugins/pipeline-core/lib/pins/concurrent-session-warning-never-fires-on-native-windows.test.mjs` |
| 57 | `consumer-push-blocked-by-late-review-unit` | `8f606e3629d92c4ff8e0e1625b28a6efd13a244c` | `plugins/pipeline-core/scripts/push-prepare.test.mjs` |
| 58 | `course-key-of-the-lineage-files-is-flagged-by-the-generic-api-key-rule` | `3363c6001c174360ada4efc712fa24ecaa86f84f` | `specs/sprint-alfred-epic/evidence/delivery-status-current.md` |
| 59 | `course-takeover-and-lineage-registration-point-at-each-other` | `8f606e3629d92c4ff8e0e1625b28a6efd13a244c` | `plugins/pipeline-core/lib/critic-course-admission.test.mjs` |
| 60 | `critic-admission-requires-a-dispatch-record-a-project-cannot-have` | `a7359e4d3ca6b44a16d501063d45c55340fadc2a` | `plugins/pipeline-core/scripts/critic-dispatch-preflight.test.mjs` |
| 61 | `critic-bound-verify-gate-stops-every-windows-project-with-cbv-root` | `6c72f7408a69857e49de8a05479fc2c8f9824b27` | `specs/sprint-alfred-epic/evidence/delivery-status-current.md` |
| 62 | `critic-cannot-complete-a-security-review-under-the-dispatch-budget-guard` | `8f606e3629d92c4ff8e0e1625b28a6efd13a244c` | `plugins/pipeline-core/lib/pins/critic-cannot-complete-a-security-review-under-the-dispatch-budget-guard.test.mjs` |
| 63 | `critic-course-lineage-files-stop-every-delta-round-on-a-briefing-violation` | `6a9b517eb375acd3bacda4ebd149f85c9ba2b597` | `specs/sprint-alfred-epic/evidence/delivery-status-current.md` |
| 64 | `critic-delta-round-has-no-sanctioned-way-to-build-its-delta-request` | `8579bee8dc77972fa12ffe6697b245da92a42965` | `plugins/pipeline-core/lib/feature-package-registration.mjs` |
| 65 | `critic-diagnostic-evidence-has-no-sanctioned-route-into-the-feature-manifest` | `e7fc393b2b912e2f031c7a85b30898c669efa492` | `plugins/pipeline-core/lib/critic-diagnostic-producer.mjs` |
| 66 | `critic-diagnostic-evidence-producer-and-registrar-disagree-on-the-location` | `e7fc393b2b912e2f031c7a85b30898c669efa492` | `plugins/pipeline-core/lib/critic-diagnostic-producer.mjs` |
| 67 | `critic-finalizer-cli-reports-scf-internal-without-the-cause` | `66cc41df5fdb0f13841a2145098738d244bb7300` | `plugins/pipeline-core/scripts/session-critic-finalizer.test.mjs` |
| 68 | `critic-follow-up-round-that-moves-a-trust-boundary-has-no-route` | `8f606e3629d92c4ff8e0e1625b28a6efd13a244c` | `plugins/pipeline-core/lib/critic-course-admission.test.mjs` |
| 69 | `critic-full-fallback-round-bindings-and-finding-disposition-role` | `8206f861412a2e1ba233570d795ff2faf4082602` | `plugins/pipeline-core/lib/pins/critic-course-consumer-chain-walk.test.mjs` |
| 70 | `critic-packet-claimed-under-an-older-version-cannot-finalize` | `e8834589d97d94c0d4f1e4055a5a4960ae755f29` | `specs/sprint-alfred-epic/evidence/delivery-status-current.md` |
| 71 | `critic-range-with-state-or-handover-files-has-no-admissible-briefing` | `a7359e4d3ca6b44a16d501063d45c55340fadc2a` | `plugins/pipeline-core/scripts/critic-dispatch-preflight.test.mjs` |
| 72 | `critic-round-cap-and-delta-scope-are-not-enforced` | `77af545826b850d3729381628589f0f6ec36e7b9` | `plugins/pipeline-core/lib/pins/critic-round-cap-and-delta-scope-are-not-enforced.test.mjs` |
| 73 | `critic-scratch-notes-write-is-refused-again` | `d760fcc6bb4b9271f7de960c7fedfc4665f8fbe8` | `plugins/pipeline-core/lib/pins/critic-scratch-notes-write-is-refused-again.test.mjs` |
| 74 | `cross-runner-chat-intake-reference-needs-host-capture` | `befb0eea37e887eb5d2f6558a3fd90a1c2ad0379` | `plugins/pipeline-core/lib/pins/cross-runner-chat-intake-reference-needs-host-capture.test.mjs` |
| 75 | `delivery-after-the-verified-candidate-has-no-route` | `8f606e3629d92c4ff8e0e1625b28a6efd13a244c` | `plugins/pipeline-core/scripts/push-prepare.test.mjs` |
| 76 | `denial-names-a-diagnosis-it-refuses` | `82b2566d533bab835f987552f5f6c55b86914aa0` | `plugins/pipeline-core/lib/pins/denial-names-a-diagnosis-it-refuses.test.mjs` |
| 77 | `design-approval-validator-rejects-json-key-reordering` | `19e454fd91c5198cd86ca3df80c3907fd4268312` | `plugins/pipeline-core/lib/pins/design-approval-validator-rejects-json-key-reordering.test.mjs` |
| 78 | `design-course-and-registrar-disagree-on-the-feature-directory` | `8b1d90e2dd014721f2f4e04b6ecfac1c07e6248c` | `plugins/pipeline-core/scripts/register-feature-package-readback.test.mjs` |
| 79 | `design-course-run-v2-refuses-its-own-documented-routes` | `8f606e3629d92c4ff8e0e1625b28a6efd13a244c` | `plugins/pipeline-core/lib/pins/design-course-run-v2-refuses-its-own-documented-routes.test.mjs` |
| 80 | `design-phase-runs-critic-advisor-and-readiness-instead-of-one-review` | `ff21799887a20fe8de87df0262c72e5a0c1a05e3` | `plugins/pipeline-core/lib/pins/design-phase-runs-critic-advisor-and-readiness-instead-of-one-review.test.mjs` |
| 81 | `design-trailer-verifier-lost-after-closure` | `7ffc96a5076cc24a294823a19e57b320b955b910` | `plugins/pipeline-core/lib/pins/design-trailer-verifier-lost-after-closure.test.mjs` |
| 82 | `design-workflow-package-omits-contract` | `8926f12863717cc2c91f045c4807298c2c48e390` | `plugins/pipeline-core/lib/pins/design-workflow-package-omits-contract.test.mjs` |
| 83 | `design-workflow-package-v2-readiness-fixture-fails-on-windows` | `77e130304ca86c17ae366b5b245ba7e4ecad5efb` | `plugins/pipeline-core/lib/pins/design-workflow-package-v2-readiness-fixture-fails-on-windows.test.mjs` |
| 84 | `desktop-app-support-is-unverified` | `19d64d4c949b48f21459aff30007917b1c54b92f` | `plugins/pipeline-core/lib/pins/desktop-app-support-is-unverified.test.mjs` |
| 85 | `disjoint-signed-hgo-actions-invalidate-one-another` | `ffdd0e8127e0515913b030c088935ee44b12417b` | `specs/sprint-alfred-epic/evidence/delivery-status-current.md` |
| 86 | `dispatch-admission-holds-the-registry-lock-for-minutes` | `3cb138f8e8c34ab161d433f0d4aed6fd445e8c27` | `plugins/pipeline-core/hooks/guard-dispatch.test.mjs` |
| 87 | `dispatch-authority-store-check-fails-on-windows` | `ab6eab48a737aef25bdaba7466d94035dbd012ad` | `plugins/pipeline-core/scripts/win-authority-rest.test.mjs` |
| 88 | `dispatch-briefing-build-cannot-read-a-spec-addendum-as-a-criterion` | `2ae35d1ae66d66c6b5ce2be6f57823e8de6202e8` | `plugins/pipeline-core/lib/spec-addendum.mjs` |
| 89 | `dispatch-budget-lock-refuses-every-subagent-call-on-windows` | `8f606e3629d92c4ff8e0e1625b28a6efd13a244c` | `plugins/pipeline-core/lib/pins/dispatch-budget-lock-refuses-every-subagent-call-on-windows.test.mjs` |
| 90 | `dispatch-guard-rejects-built-in-capitalized-agent-types` | `2df172bb5f5128fdd1f332e30274334c5daa5220` | `plugins/pipeline-core/lib/pins/dispatch-guard-rejects-built-in-capitalized-agent-types.test.mjs` |
| 91 | `dispatch-record-log-stays-empty-despite-mandatory-phase-entries` | `fa67c5e7ba3a83ba8e0ef2056c5ba2181e15c0ef` | `plugins/pipeline-core/lib/pins/dispatch-record-log-stays-empty-despite-mandatory-phase-entries.test.mjs` |
| 92 | `dispatch-record-ownership-binds-an-attempted-creation` | `1931e07b009108dca9487a8e65ccfec9881c1ec4` | `plugins/pipeline-core/lib/pins/dispatch-record-ownership-binds-an-attempted-creation.test.mjs` |
| 93 | `dispatch-records-land-under-specs-evidence` | `b0835183429117147517aa9cf4596be33b34604d` | `plugins/pipeline-core/lib/pins/dispatch-records-land-under-specs-evidence.test.mjs` |
| 94 | `draft-guard-blocks-the-sanctioned-recovery-wrappers` | `82b2566d533bab835f987552f5f6c55b86914aa0` | `plugins/pipeline-core/lib/guard/devplan-shell-sanctioned-recovery.test.mjs` |
| 95 | `draft-phase-guard-blocks-mandatory-bootstrap-preflight` | `5e215c4a89c247857eda7b35232ecc88ab112f67` | `plugins/pipeline-core/lib/pins/draft-phase-guard-blocks-mandatory-bootstrap-preflight.test.mjs` |
| 96 | `early-dispatches-are-layer-packages-not-vertical-slices` | `bdb11450cdd510cdffe9b1ca23d5cfa993a8b536` | `plugins/pipeline-core/scripts/dispatch-briefing.test.mjs` |
| 97 | `elephant-main-context-spent-on-wake-ups-and-inline-reads` | `f114d7c6f4c39e0fa87ad9a78d1e1bd52da41300` | `plugins/pipeline-core/lib/pins/elephant-main-context-spent-on-wake-ups-and-inline-reads.test.mjs` |
| 98 | `every-dispatch-pays-a-bootstrap-receipt-detour` | `061e208f5b0218d137fe7614ca44635a6a2a388a` | `plugins/pipeline-core/lib/pins/every-dispatch-pays-a-bootstrap-receipt-detour.test.mjs` |
| 99 | `every-runnable-entry-answers-help` | `48ca10b0a660d9263321de47d110d62b40ef2fc3` | `plugins/pipeline-core/scripts/cli-help.test.mjs` |
| 100 | `evidence-artifacts-carry-no-commit-identity` | `65d8334f24727fcd5ad2fdf7c5beb8bee77d358c` | `plugins/pipeline-core/lib/pins/evidence-artifacts-carry-no-commit-identity.test.mjs` |
| 101 | `existing-signing-key-reuse-deadlocks-onboarding` | `5908b61345ac2cce0a0bff7a5dc2d2611627cc6a` | `plugins/pipeline-core/lib/pins/existing-signing-key-reuse-deadlocks-onboarding.test.mjs` |
| 102 | `feature-branch-push-admitted-without-signature-approval` | `629edbc776b287c4d3b168c1973f24fbe138fd71` | `plugins/pipeline-core/lib/pins/feature-branch-push-admitted-without-signature-approval.test.mjs` |
| 103 | `feature-close-reconcile-route-is-undocumented` | `24a8e6a7c75b5e60ae35ca21a04e7d1938555440` | `plugins/pipeline-core/scripts/finish-feature.mjs` |
| 104 | `finalized-legacy-packet-receipt-digest-refused-by-export` | `66cc41df5fdb0f13841a2145098738d244bb7300` | `plugins/pipeline-core/scripts/session-critic-finalizer.test.mjs` |
| 105 | `first-enrollment-enters-retirement-before-consent` | `18c06f27b65f569a3780ebc258dd0cef5aea10ac` | `plugins/pipeline-core/lib/pins/first-enrollment-enters-retirement-before-consent.test.mjs` |
| 106 | `fitness-class-6-blocks-documentation-modules-without-a-verification-entry` | `837dfc353f26c4f5e0f7531bf79bd0f8c2f1f6ec` | `plugins/pipeline-core/scripts/architecture-fitness.mjs` |
| 107 | `follow-up-round-lineage-fails-in-session-mode` | `66cc41df5fdb0f13841a2145098738d244bb7300` | `plugins/pipeline-core/scripts/session-critic-finalizer.test.mjs` |
| 108 | `foreign-worktree-closes-the-implementation-gate` | `82b2566d533bab835f987552f5f6c55b86914aa0` | `plugins/pipeline-core/lib/pins/foreign-worktree-closes-the-implementation-gate.test.mjs` |
| 109 | `gate-strength-shell-refuses-admitted-reads` | `751a94f18df858859216f05efd631dc7adb2c9e5` | `plugins/pipeline-core/lib/guard/read-command-diagnosis.test.mjs` |
| 110 | `generated-goldfish-briefing-names-a-repository-root-file-a-consumer-does-not-have` | `5e2909ee23c240744a2478451c1c7a2173153441` | `specs/sprint-alfred-epic/evidence/delivery-status-current.md` |
| 111 | `gh-delivery-classifier-is-not-wired` | `d39f0b27509d4145211f6920321fbbe089afbc43` | `plugins/pipeline-core/lib/pins/gh-delivery-classifier-is-not-wired.test.mjs` |
| 112 | `git-for-windows-2-56-rejects-git-config-global-nul` | `58ae0afed8f1456eb50fceb5b36eb72cbca89906` | `specs/sprint-alfred-epic/evidence/delivery-status-current.md` |
| 113 | `git-hook-runtime-snapshot-omits-protected-baseline-catalog` | `16ea61d9316994cb931ae771ad50a311f691aa98` | `specs/sprint-alfred-epic/evidence/delivery-status-current.md` |
| 114 | `git-hook-runtime-snapshots-are-never-collected` | `79aa597bf8d09a95f71756960daaef9c3ea74add` | `plugins/pipeline-core/scripts/pipeline-start-preflight.mjs` |
| 115 | `git-hook-runtime-snapshots-go-stale-after-plugin-changes` | `4ea7a86b7fc257621a006f0d4b379baae6784d68` | `plugins/pipeline-core/lib/pins/git-hook-runtime-snapshots-go-stale-after-plugin-changes.test.mjs` |
| 116 | `git-push-classifier-misses-env-s-and-editor-bang` | `1e2592108d510931724e2e3847aa3092206f179b` | `plugins/pipeline-core/lib/pins/git-push-classifier-misses-env-s-and-editor-bang.test.mjs` |
| 117 | `gitleaks-content-suppression-does-not-match-on-windows` | `0f617733aeb2088222d7f7f89ca03efcab6f01fa` | `plugins/pipeline-core/lib/pins/gitleaks-content-suppression-does-not-match-on-windows.test.mjs` |
| 118 | `gitleaks-repair-does-not-check-that-the-moved-value-is-the-reviewed-one` | `f63ddfce293c9b03eb7de32ce7b72971bc72551f` | `plugins/pipeline-core/lib/pins/gitleaks-repair-does-not-check-that-the-moved-value-is-the-reviewed-one.test.mjs` |
| 119 | `gitleaks-repair-ignore-cli-is-a-no-op-on-windows` | `a86424075bd9371a68f88f0273c5b91e230a629e` | `plugins/pipeline-core/lib/pins/gitleaks-repair-ignore-cli-is-a-no-op-on-windows.test.mjs` |
| 120 | `goldfish-budgets-omit-the-closing-ceremony` | `79f2919f773063dcba9711c1c8101bf51cef4994` | `plugins/pipeline-core/lib/pins/goldfish-budgets-omit-the-closing-ceremony.test.mjs` |
| 121 | `goldfish-bugfix-module-conflicts-with-qg-04` | `1e2592108d510931724e2e3847aa3092206f179b` | `plugins/pipeline-core/lib/pins/goldfish-bugfix-module-conflicts-with-qg-04.test.mjs` |
| 122 | `goldfish-test-briefs-lack-targeted-and-quick-command-routes` | `792b6348bf3c49149e34fe26b26377256a71f397` | `plugins/pipeline-core/lib/pins/goldfish-test-briefs-lack-targeted-and-quick-command-routes.test.mjs` |
| 123 | `governance-scope-rejects-readonly-host-git-control` | `ce86fc0c08cb30497d9c5a77933dd669230290e3` | `plugins/pipeline-core/lib/pins/governance-scope-rejects-readonly-host-git-control.test.mjs` |
| 124 | `greenfield-approval-policy-applies-after-intake-transition` | `76d9fbbd69eb3e81099368d6574114e4330ca31e` | `plugins/pipeline-core/lib/pins/greenfield-approval-policy-applies-after-intake-transition.test.mjs` |
| 125 | `greenfield-design-course-cost-and-proportionality` | `3cb138f8e8c34ab161d433f0d4aed6fd445e8c27` | `plugins/pipeline-core/lib/pins/greenfield-design-course-cost-and-proportionality.test.mjs` |
| 126 | `greenfield-machine-output-and-skill-budget` | `01680fa2659a326bb8c8714ec6f99d2b97204858` | `plugins/pipeline-core/lib/pins/greenfield-machine-output-and-skill-budget.test.mjs` |
| 127 | `greenfield.g33.post-close-push-continuity` | `8f606e3629d92c4ff8e0e1625b28a6efd13a244c` | `plugins/pipeline-core/scripts/push-prepare.test.mjs` |
| 128 | `greenfield.r2.agent-frontmatter-effort-overrides-configured-route` | `bdb11450cdd510cdffe9b1ca23d5cfa993a8b536` | `plugins/pipeline-core/scripts/dispatch-briefing.test.mjs` |
| 129 | `greenfield.r2.behavioral-evidence-oracle` | `2cf1f5bd693296853e19bb4d74087e769cc83557` | `plugins/pipeline-core/scripts/verify-evidence-producer.test.mjs` |
| 130 | `greenfield.r2.branch-checkout-runtime-continuity` | `3cb138f8e8c34ab161d433f0d4aed6fd445e8c27` | `plugins/pipeline-core/scripts/pipeline-state.mjs` |
| 131 | `greenfield.r2.concurrent-hooks-refuse-dispatch-on-registry-lock` | `bdb11450cdd510cdffe9b1ca23d5cfa993a8b536` | `plugins/pipeline-core/scripts/dispatch-briefing.test.mjs` |
| 132 | `greenfield.r2.critic-diagnostic-evidence-carry` | `e7fc393b2b912e2f031c7a85b30898c669efa492` | `plugins/pipeline-core/lib/critic-diagnostic-producer.mjs` |
| 133 | `greenfield.r2.critic-finalizer-original-independence` | `66cc41df5fdb0f13841a2145098738d244bb7300` | `plugins/pipeline-core/scripts/session-critic-finalizer.test.mjs` |
| 134 | `greenfield.r2.critic-generated-manifest-reference` | `a7359e4d3ca6b44a16d501063d45c55340fadc2a` | `plugins/pipeline-core/scripts/critic-dispatch-preflight.test.mjs` |
| 135 | `greenfield.r2.critic-validation-transaction-recovery` | `66cc41df5fdb0f13841a2145098738d244bb7300` | `plugins/pipeline-core/scripts/session-critic-finalizer.test.mjs` |
| 136 | `greenfield.r2.guard-denials-fill-the-override-request-namespace` | `3d588a228de2a999c4df183647f8a2a90396e4dd` | `plugins/pipeline-core/lib/human-guard-override-disjoint.test.mjs` |
| 137 | `greenfield.r2.onboarding-identity-and-actor-reuse` | `3cb138f8e8c34ab161d433f0d4aed6fd445e8c27` | `plugins/pipeline-core/lib/project-onboarding-v3.test.mjs` |
| 138 | `greenfield.r2.ref-updating-git-runs-before-bootstrap` | `e6ce32bbe62b57fde3eb7fb60994b023cc697b70` | `plugins/pipeline-core/hooks/guard-lifecycle-ready.test.mjs` |
| 139 | `greenfield.r2.transfer-invalidates-plan-approval` | `80c2eac9d21f5a86a145a20905024d5fdfc57624` | `plugins/pipeline-core/scripts/rebind-approval.test.mjs` |
| 140 | `greenfield.r2.windows-lock-release-postcondition` | `ab6eab48a737aef25bdaba7466d94035dbd012ad` | `plugins/pipeline-core/scripts/win-authority-rest.test.mjs` |
| 141 | `greenfield.r2.windows-main-entry-identity` | `83f43f614956583ffbd59ab75e09b1053cf269c5` | `plugins/pipeline-core/scripts/win-authority-readiness-and-preflight.test.mjs` |
| 142 | `greenfield.r2.windows-session-lock-owner-recovery` | `ab6eab48a737aef25bdaba7466d94035dbd012ad` | `plugins/pipeline-core/scripts/win-authority-rest.test.mjs` |
| 143 | `guard-dispatch-suite-red-before-the-hotfix` | `b206d17cb41b61bc66903cd2b18409cf0531a97b` | `plugins/pipeline-core/hooks/guard-dispatch.test.mjs` |
| 144 | `guard-override-request-digest-drifts-after-arming` | `8f10fb9025e13d35a426f801d9de1fb5e5d0a561` | `plugins/pipeline-core/lib/pins/guard-override-request-digest-drifts-after-arming.test.mjs` |
| 145 | `guard-push-refuses-a-read-only-git-grep-no-index-as-ambiguous-push-target` | `b16529e110d0770b4bc349aa143d5c5edd1ae9b5` | `plugins/pipeline-core/lib/pins/guard-push-refuses-a-read-only-git-grep-no-index-as-ambiguous-push-target.test.mjs` |
| 146 | `guard-push-refuses-read-only-git-without-push` | `49e72ad707cf21c6cd1224bcd182979013fae331` | `plugins/pipeline-core/lib/pins/guard-push-refuses-read-only-git-without-push.test.mjs` |
| 147 | `guard-push-treats-gitleaks-as-a-git-command` | `3310b728f0f345572cc8b61c37f39fa49be1dc90` | `plugins/pipeline-core/lib/pins/guard-push-treats-gitleaks-as-a-git-command.test.mjs` |
| 148 | `guard-suite-fails-60-tests-on-native-windows` | `4c4599ff4c3bf0ce3a8ce439c3586d6c59376469` | `specs/sprint-alfred-epic/evidence/delivery-status-current.md` |
| 149 | `half-moved-feature-directory-locks-every-shell-and-source-write` | `e6ce32bbe62b57fde3eb7fb60994b023cc697b70` | `plugins/pipeline-core/hooks/guard-lifecycle-ready.test.mjs` |
| 150 | `heredoc-fed-to-non-shell-command-runners-is-data-to-the-push-classifier` | `8f606e3629d92c4ff8e0e1625b28a6efd13a244c` | `plugins/pipeline-core/lib/pins/heredoc-fed-to-non-shell-command-runners-is-data-to-the-push-classifier.test.mjs` |
| 151 | `hgo-patch-preflight-before-signature` | `8b779b160018fe41a7e7ec447e37690873dddd52` | `plugins/pipeline-core/lib/pins/hgo-patch-preflight-before-signature.test.mjs` |
| 152 | `host-crash-during-verify-leaves-a-descriptor-no-recovery-verb-can-clear` | `1e2592108d510931724e2e3847aa3092206f179b` | `plugins/pipeline-core/lib/pins/host-crash-during-verify-leaves-a-descriptor-no-recovery-verb-can-clear.test.mjs` |
| 153 | `installed-design-trailer-example-is-rejected-by-git-guard` | `38827ea599ab43d0462bbcb3fa619746699ef03d` | `plugins/pipeline-core/lib/pins/installed-design-trailer-example-is-rejected-by-git-guard.test.mjs` |
| 154 | `kernel-closure-check-masks-violations-after-the-first` | `13b09fa008529e882ddf7e9905f12742e6a3e6e1` | `plugins/pipeline-core/lib/pins/kernel-closure-check-masks-violations-after-the-first.test.mjs` |
| 155 | `mandatory-hook-readiness-returned-refusal-skips-rollback` | `c17ea62e03c80e1ebdd6a73f9395524ccd3f437c` | `plugins/pipeline-core/lib/pins/mandatory-hook-readiness-returned-refusal-skips-rollback.test.mjs` |
| 156 | `missing-docs-adr-directory-blocks-implementation-entry` | `837dfc353f26c4f5e0f7531bf79bd0f8c2f1f6ec` | `plugins/pipeline-core/lib/architecture-entry-readiness.mjs` |
| 157 | `model-family-approval-with-automatic-version-upgrades` | `02eb66be39fba7e28cdaf6dccbd0022a5831aa62` | `plugins/pipeline-core/lib/pins/model-family-approval-with-automatic-version-upgrades.test.mjs` |
| 158 | `model-role-bootstrap-is-always-unavailable-on-native-windows` | `5e215c4a89c247857eda7b35232ecc88ab112f67` | `plugins/pipeline-core/lib/pins/model-role-bootstrap-is-always-unavailable-on-native-windows.test.mjs` |
| 159 | `model-role-confirmation-prompt-obscures-required-digest` | `c4cd785a502499279fd7c16177eec27a04a01708` | `plugins/pipeline-core/lib/pins/model-role-confirmation-prompt-obscures-required-digest.test.mjs` |
| 160 | `native-patch-rename-drops-protected-content-markers` | `dcf29893e7142ab2fc83b687c27c430477ef3647` | `plugins/pipeline-core/lib/pins/native-patch-rename-drops-protected-content-markers.test.mjs` |
| 161 | `no-route-back-to-install-after-project-uninstall` | `844ddec0c284ff23adaf5fd5aabfd3b47af65531` | `plugins/pipeline-core/lib/project-uninstall.test.mjs` |
| 162 | `no-uninstall-path-for-a-repository-that-once-opted-in` | `041819ac7ff21363e9f711aad7177329d7539b5c` | `plugins/pipeline-core/lib/pins/no-uninstall-path-for-a-repository-that-once-opted-in.test.mjs` |
| 163 | `node-v24-on-windows-creates-a-real-nul-file` | `a8284bae2efddbb24064db06e8c3830802d248cc` | `plugins/pipeline-core/lib/pins/node-v24-on-windows-creates-a-real-nul-file.test.mjs` |
| 164 | `nongit-retirement-reader-calls-inaccessible-controller-helper` | `b6ef48160618d5fbc2c3452f3ee6bcd7b9315f9e` | `plugins/pipeline-core/lib/pins/nongit-retirement-reader-calls-inaccessible-controller-helper.test.mjs` |
| 165 | `onboarding-init-greenfield-matrix-is-serial-and-slow` | `0f3c65c28882a98392e4ff8d1c8bd4274189994e` | `plugins/pipeline-core/lib/pins/onboarding-init-greenfield-matrix-is-serial-and-slow.test.mjs` |
| 166 | `onboarding-test-runner-reports-async-pass-before-settlement` | `2df172bb5f5128fdd1f332e30274334c5daa5220` | `plugins/pipeline-core/lib/pins/onboarding-test-runner-reports-async-pass-before-settlement.test.mjs` |
| 167 | `opus-critic-only-batched-for-architecture-and-security` | `c0c210c36f9d111cdadde98f6b28162ce63af748` | `plugins/pipeline-core/lib/pins/opus-critic-only-batched-for-architecture-and-security.test.mjs` |
| 168 | `outside-root-read-label-skips-option-value-file-tokens` | `e601dfd23318a7cdd7f87e0796797abb736ebe03` | `plugins/pipeline-core/lib/pins/outside-root-read-label-skips-option-value-file-tokens.test.mjs` |
| 169 | `passive-read-policy-admits-uncovered-credential-files-and-rg-follow` | `97c1fd9136f67a105a7e40b88338f86f1a2f9dc2` | `plugins/pipeline-core/lib/pins/passive-read-policy-admits-uncovered-credential-files-and-rg-follow.test.mjs` |
| 170 | `pipeline-hooks-act-in-repositories-that-never-opted-in` | `99e0fba9516f362a4bbcdfbe17a6c56313875467` | `plugins/pipeline-core/lib/pins/pipeline-hooks-act-in-repositories-that-never-opted-in.test.mjs` |
| 171 | `powershell-bypasses-onboarding-read-boundary` | `ee05ce971b7f5e241f0f7efbe0dedde43a5fb883` | `plugins/pipeline-core/lib/pins/powershell-bypasses-onboarding-read-boundary.test.mjs` |
| 172 | `preflight-establishes-runner-prerequisites` | `c0b837599fd023cc7e1b9f9db0d002c090a724e0` | `specs/sprint-alfred-epic/evidence/delivery-status-current.md` |
| 173 | `preflight-hides-the-git-error-behind-gs-git-unavailable` | `9b0890d5c59653967cea44dd10a954cff4cf5a73` | `plugins/pipeline-core/lib/pins/preflight-hides-the-git-error-behind-gs-git-unavailable.test.mjs` |
| 174 | `preflight-with-a-forward-slash-plugin-path-records-no-bootstrap-receipt` | `29984e731f2d16083a3a45f293d94b0d60d4f3ec` | `plugins/pipeline-core/lib/pins/preflight-with-a-forward-slash-plugin-path-records-no-bootstrap-receipt.test.mjs` |
| 175 | `private-temp-root-not-secure-branch-has-no-test-seam` | `5e939278bf41fce6d190707a49bacfd3d0f988ef` | `plugins/pipeline-core/lib/pins/private-temp-root-not-secure-branch-has-no-test-seam.test.mjs` |
| 176 | `protected-baseline-rejects-canonical-discarded-idle-state` | `105ed7b74a2fc883c706675b05761a57063956f9` | `plugins/pipeline-core/lib/pins/protected-baseline-rejects-canonical-discarded-idle-state.test.mjs` |
| 177 | `protected-guard-imports-unprotected-grammar-and-classifier` | `3cb138f8e8c34ab161d433f0d4aed6fd445e8c27` | `plugins/pipeline-core/lib/guard/guard-split-contract.test.mjs` |
| 178 | `push-approval-record-folds-at-push-close` | `8f606e3629d92c4ff8e0e1625b28a6efd13a244c` | `plugins/pipeline-core/scripts/push-prepare.test.mjs` |
| 179 | `push-classifier-deny-list-does-not-converge` | `5c8fb499dec23cd66a48813c4519e41d875b7633` | `plugins/pipeline-core/lib/pins/push-classifier-deny-list-does-not-converge.test.mjs` |
| 180 | `push-classifier-misreads-backslash-escaped-quotes` | `1e2592108d510931724e2e3847aa3092206f179b` | `plugins/pipeline-core/lib/pins/push-classifier-misreads-backslash-escaped-quotes.test.mjs` |
| 181 | `push-review-of-a-feature-with-course-history-ends-in-cca-parent` | `8f606e3629d92c4ff8e0e1625b28a6efd13a244c` | `plugins/pipeline-core/lib/critic-course-admission.test.mjs` |
| 182 | `push-review-waiver-has-no-committed-approval-evidence` | `8f606e3629d92c4ff8e0e1625b28a6efd13a244c` | `plugins/pipeline-core/scripts/push-prepare.test.mjs` |
| 183 | `read-blocks-and-misleading-denial-texts-across-runners` | `609c31e32a5ea7122bbb4399a6b000c6feca4af9` | `plugins/pipeline-core/lib/pins/read-blocks-and-misleading-denial-texts-across-runners.test.mjs` |
| 184 | `read-only-guard-admits-execution-and-output-options` | `97c1fd9136f67a105a7e40b88338f86f1a2f9dc2` | `plugins/pipeline-core/lib/pins/read-only-guard-admits-execution-and-output-options.test.mjs` |
| 185 | `reconnect-sandbox-empty-child-output-breaks-bootstrap` | `582c9dee90c2cb2d994b8ed58159afbed4615725` | `plugins/pipeline-core/lib/pins/reconnect-sandbox-empty-child-output-breaks-bootstrap.test.mjs` |
| 186 | `report-05-consumer-findings` | `c23df261d0c3ea53b3296a7a6c1d83c81fad7d0f` | `specs/sprint-alfred-epic/evidence/delivery-status-current.md` |
| 187 | `retirement-reader-masks-typed-unsafe-layout-inspection` | `43419638cdfe057515e5046fa3453209221914cb` | `plugins/pipeline-core/lib/pins/retirement-reader-masks-typed-unsafe-layout-inspection.test.mjs` |
| 188 | `revised-native-design-cannot-reach-a-new-advisor-course` | `3cb138f8e8c34ab161d433f0d4aed6fd445e8c27` | `plugins/pipeline-core/lib/pins/revised-native-design-cannot-reach-a-new-advisor-course.test.mjs` |
| 189 | `role-route-preflight-with-self-dispatch-fallback` | `3cb138f8e8c34ab161d433f0d4aed6fd445e8c27` | `plugins/pipeline-core/lib/pins/role-route-preflight-with-self-dispatch-fallback.test.mjs` |
| 190 | `routine-repair-loop-must-not-need-the-human` | `dd7a422b12c277a3ad7e98c15448c7c67fda90d6` | `plugins/pipeline-core/lib/routine-repair.mjs` |
| 191 | `scratch-has-no-retention-and-no-durability-check` | `1e2592108d510931724e2e3847aa3092206f179b` | `plugins/pipeline-core/lib/pins/scratch-has-no-retention-and-no-durability-check.test.mjs` |
| 192 | `scratch-must-remain-writable-across-lifecycle-states` | `c0c61a3766ee58ceec7dc4e0c314afd15432a7c4` | `plugins/pipeline-core/lib/pins/scratch-must-remain-writable-across-lifecycle-states.test.mjs` |
| 193 | `script-mediated-writes-bypass-protected-test-paths` | `f9c7c0a14ff353d101285e2474f7c411c3f38034` | `plugins/pipeline-core/lib/pins/script-mediated-writes-bypass-protected-test-paths.test.mjs` |
| 194 | `semgrep-console-coverage-note-has-no-test` | `4c04340aad22ee3533b3ba7df8aeca2079390ebe` | `plugins/pipeline-core/lib/pins/semgrep-console-coverage-note-has-no-test.test.mjs` |
| 195 | `semgrep-partial-parsing-warnings-fail-the-whole-scan` | `72dbaffeff521c22b64a29136e0ba818c139a246` | `plugins/pipeline-core/lib/pins/semgrep-partial-parsing-warnings-fail-the-whole-scan.test.mjs` |
| 196 | `session-readiness-drops-to-partial-after-bootstrap-ready` | `458d8d4505da6daeecbd0c9c0543ebb115da31fb` | `plugins/pipeline-core/lib/pins/session-readiness-drops-to-partial-after-bootstrap-ready.test.mjs` |
| 197 | `shell-classifier-faults-on-heredoc-body-text` | `7e23d06ff432a6d4ed5d3f8600fd5ebc2d96aabc` | `plugins/pipeline-core/lib/pins/shell-classifier-faults-on-heredoc-body-text.test.mjs` |
| 198 | `shell-grammar-file-is-a-kernel-path-without-capability-placement` | `f6b31c32ea2bc4df8dd4c52b347a11b6d2caf1bb` | `plugins/pipeline-core/lib/pins/shell-grammar-file-is-a-kernel-path-without-capability-placement.test.mjs` |
| 199 | `sign-intent-bare-openssl-spawn-searches-the-working-directory-on-windows` | `d49737b34cc2c87c90cedafad11ac7ad22b026e7` | `plugins/pipeline-core/lib/pins/sign-intent-bare-openssl-spawn-searches-the-working-directory-on-windows.test.mjs` |
| 200 | `sign-intent-disclosure-scan-blocks-for-minutes` | `d297d8f3d0863df717310ee2b222b087952134ae` | `plugins/pipeline-core/lib/pins/sign-intent-disclosure-scan-blocks-for-minutes.test.mjs` |
| 201 | `signature-approvals-dirty-the-tracked-state-file` | `8f606e3629d92c4ff8e0e1625b28a6efd13a244c` | `plugins/pipeline-core/scripts/push-prepare.test.mjs` |
| 202 | `signature-ceremony-requires-operator-work-and-breaks` | `18e0a24d3191960131fb8fe423bbed2485bab0b9` | `plugins/pipeline-core/lib/pins/signature-ceremony-requires-operator-work-and-breaks.test.mjs` |
| 203 | `signed-quality-package-route-is-not-agent-operable-on-windows` | `8ba575bff8dbb4b71023421133f26808f156c6dc` | `plugins/pipeline-core/lib/pins/signed-quality-package-route-is-not-agent-operable-on-windows.test.mjs` |
| 204 | `signing-default-test-fixture-root-escapes-the-repository` | `08752960915d1576a7de91041feb22cecfacb1f2` | `plugins/pipeline-core/lib/pins/signing-default-test-fixture-root-escapes-the-repository.test.mjs` |
| 205 | `signing-prompt-prints-the-whole-review-package` | `8f606e3629d92c4ff8e0e1625b28a6efd13a244c` | `plugins/pipeline-core/lib/pins/signing-prompt-prints-the-whole-review-package.test.mjs` |
| 206 | `source-agent-definition-change-locks-that-agent-until-install` | `3ec87cfc1aa43da590ab816c3d0b6cc1f36df95f` | `plugins/pipeline-core/lib/pins/source-agent-definition-change-locks-that-agent-until-install.test.mjs` |
| 207 | `the-agy-installer-writes-a-machine-path-into-a-tracked-file` | `c7e5be925d9dba488a61673e0168bc3a709231d4` | `plugins/pipeline-core/install-agy.test.mjs` |
| 208 | `the-first-dispatch-in-a-consumer-repository-takes-four-guard-round-trips` | `de4956085cbae9efded7cd60ce1734253c30e783` | `plugins/pipeline-core/scripts/prepare-dispatch.test.mjs` |
| 209 | `the-pipeline-does-not-meet-the-module-and-size-rules-it-imposes-on-projects` | `66f72e27a745e02a1f976e52c4befacd776d19fc` | `scripts/arch-release-numbers.mjs` |
| 210 | `the-signature-command-reaches-the-po-only-after-the-blocking-wait` | `24a8e6a7c75b5e60ae35ca21a04e7d1938555440` | `plugins/pipeline-core/scripts/finish-feature.test.mjs` |
| 211 | `three-runner-happy-path-with-two-po-approvals` | `3cb138f8e8c34ab161d433f0d4aed6fd445e8c27` | `plugins/pipeline-core/lib/pins/three-runner-happy-path-with-two-po-approvals.test.mjs` |
| 212 | `transfer-redaction-alters-digest-bound-files` | `4229ea0e4a2b8fb8496677c70d1125ff67a870fa` | `plugins/pipeline-core/lib/pins/transfer-redaction-alters-digest-bound-files.test.mjs` |
| 213 | `unasked-advisor-export-consent-in-fresh-seed` | `76d9fbbd69eb3e81099368d6574114e4330ca31e` | `plugins/pipeline-core/lib/pins/unasked-advisor-export-consent-in-fresh-seed.test.mjs` |
| 214 | `verify-for-an-older-commit-demands-package-lock-in-a-pnpm-project` | `25afd4140ad4edbe54f3e23f952dc123a3c5854a` | `plugins/pipeline-core/lib/sbom-lockfile-readers.test.mjs` |
| 215 | `verify-on-a-wsl-mnt-drive-checkout-hides-its-reason` | `5e215c4a89c247857eda7b35232ecc88ab112f67` | `plugins/pipeline-core/lib/pins/verify-on-a-wsl-mnt-drive-checkout-hides-its-reason.test.mjs` |
| 216 | `windows-directory-fsync-eperm-blocks-critic-admit` | `692301fd945a3f4c1cff9df463970c53a473cbb9` | `specs/sprint-alfred-epic/evidence/delivery-status-current.md` |
| 217 | `windows-greenfield-scratch-write-denied` | `5e215c4a89c247857eda7b35232ecc88ab112f67` | `plugins/pipeline-core/lib/pins/windows-greenfield-scratch-write-denied.test.mjs` |
| 218 | `windows-os-temp-root-dacl-fails-private-state-assurance-for-test-fixtures` | `18bfd534ddd8f2ee1c009540d3619d4c1caeb5f0` | `plugins/pipeline-core/lib/pins/windows-os-temp-root-dacl-fails-private-state-assurance-for-test-fixtures.test.mjs` |
| 219 | `windows-pre-push-installer-fsync-and-relative-action` | `f309462a87b7011235d0d7b0c029c9a82218486c` | `plugins/pipeline-core/lib/pins/windows-pre-push-installer-fsync-and-relative-action.test.mjs` |
| 220 | `windows-private-state-check-counts-acls-inherited-from-above-the-repository` | `83f43f614956583ffbd59ab75e09b1053cf269c5` | `plugins/pipeline-core/scripts/win-authority-readiness-and-preflight.test.mjs` |
| 221 | `worktree-process-start-parser-misreads-spaced-comm` | `be9d8615b14b0334d3f266ebd865b6f57c93d16a` | `plugins/pipeline-core/lib/pins/worktree-process-start-parser-misreads-spaced-comm.test.mjs` |
| 222 | `worktrees-share-onboarding-private-state-with-root-bound-intake` | `5e215c4a89c247857eda7b35232ecc88ab112f67` | `plugins/pipeline-core/lib/pins/worktrees-share-onboarding-private-state-with-root-bound-intake.test.mjs` |
