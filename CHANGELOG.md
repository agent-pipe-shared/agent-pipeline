# Changelog

All notable changes to Agent-Pipeline are documented here. `0.6.3` is the
most recently published version; `0.6.0` was a candidate and was never
published. A version recorded here is not, by itself, a tag, GitHub Release,
marketplace publication, remote readback, or production-support claim. Read
the corresponding release evidence for those observations.

Format based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/). Versioning per [ADR-0002](docs/adr/0002-versioning-sha-then-semver.md): the `0.4.0` release candidate uses stable SemVer surfaces; a version in this file is not a tag, GitHub Release, marketplace publication, or remote readback.

## [Unreleased] — 0.7.0 local architecture candidate

Not a tag, not a release, not a publication claim. This section accumulates the
Sprint Alfred scope built locally after `0.6.3` through Candidate 101 (`0` open
`sprint: alfred` backlog items at Candidate 65). The last recorded clean full
count is the Candidate 65 Full Verify (`1,239 / 1,239` GREEN on `b7ff07ea1`,
security scan CLEAN); the final `0.7.0` Full Verify is pending. Candidate 101
(`e32da9b11`, 2026-12-13, Node `v26.15.0`) passed its pre-Full-Verify readiness
checks: `11 / 11` `post-sitting-checks` (including `kernel-closure`), `0 / 0`
`arch-release-numbers` (`0` over-1,000-line non-test files, `0` upward
`lib`/`lib/guard` edges, `10 / 10` modules), `security-scan` CLEAN (`0` findings
with v1/v2 scanner versions populated), `check-close-security-completeness`
ADMITTED, `check-required-evidence-not-ignored` GREEN (D106 renewed to
`2027-01-31`), `check-adr-consistency` `130 / 130` ADRs (`35` retained drafts),
and `check-private-identifiers` CLEAN.
Status words match `0.6.2`: **built**, **gated**, **wired**, **exercised**.
Greenfield runs completed across Claude Code, Codex, and Antigravity
(Linux/WSL, macOS, Windows). Final `0.7.0` qualification (fresh `T7` reader
review, `docs/doc-reconciliation.md`, SemVer `0.7.0` freeze, Full Verify +
CLEAN Security Scan, Critic / `ADR-0110` disposition, `GS-16/GS-17` close
acknowledgement, signed PO acceptance) stays pending.

### Added

- **Staged architecture adoption, fitness enforcement, and concept maps**
  (`ADR-0086`–`ADR-0088`, `architecture/map/`, `architecture-adoption.mjs`,
  `architecture-fitness.mjs`, `architecture-boundary-check.mjs`):
  repositories without an adoption state receive a bounded roadmap proposal and
  require a durable PO disposition before planning proceeds. Concept maps
  (OKF v0.1), module inventories, 10-class fitness evaluation, boundary-policy
  ratchets (`<= 1,000` lines per non-test source file), compiled ADR summaries,
  and typed feature-close architecture impact make architecture governance a
  continuously verified surface. **Built. Gated. Wired. Exercised** (self-repo
  reaches `0 / 0` boundary exceptions, `0` non-test files over 1,000 lines,
  `0` upward `lib`/`lib/guard` edges, and `10 / 10` fitness modules).
- **Three-runner parity across Claude Code, Codex, and Antigravity (CLI and
  CLI-less Desktop/IDE)** (`install-agy.mjs`, `antigravity-plugin-topology.mjs`,
  `antigravity-pretool-guard.mjs`, `codex-pretool-guard.mjs`,
  `runner-switch.mjs`): unified onboarding, session bootstrap preflight,
  mid-flight `runner-switch.mjs`, direct global/workspace registration for
  CLI-less Antigravity Desktop 2.0 / IDE, explicit gitless local-copy provenance
  (`--allow-unattested-local-copy`), and Antigravity `pro`-tier Critic parity
  with stamped dynamic envelopes. **Built. Gated. Wired. Exercised** (Round 9
  cross-runner greenfield runs across Claude Code, Codex, and Antigravity
  Desktop Windows).
- **Deterministic review-quality and diff-only delta enforcement**
  (`critic-briefing-build.mjs`, `critic-split.mjs`, `fanout-governor.mjs`,
  `session-critic-finalizer.mjs`, `design-review-receipt.mjs`,
  `check-doc-reader-binding.mjs`):
  - Full Round-1 Critics split automatically above `3,000` LOC even when
    `changedFiles <= 18` (`SCF-SPLIT-REQUIRED`), with `fanout-governor.mjs`
    defaulting to `"enforce"` (`FANOUT-WAVE-INCOMPLETE`).
  - Uncapped Critic delta rounds (`D190`) sized by `git diff --numstat` hunks,
    bound to prose-free `delta-targets.json` coordinates, with mechanical
    quarantine of out-of-hunk delta findings (`CRL-DELTA-FINDING-OUTSIDE-HUNKS`).
  - Parallel module-scoped correction fixers enforced against monolith
    corrections (`DBG-CORRECTION-CROSS-MODULE-MONOLITH`), plus selective
    shared-module fan-in hints in dispatch briefings.
  - Diff-only Design Review and Reader Review (`--delta-snapshot`) delta gates,
    plus `prepare-dispatch.mjs reader-review` consumer fallback.
  **Built. Gated. Wired.**
- **Software Bill of Materials (SBOM), Trivy IaC scanning, and baseline-diff
  Semgrep/Trivy gates** (`ADR-0091`–`ADR-0094`, `ADR-0103`,
  `sbom-discovery.mjs`, `security-scan.mjs`, `toolchain-preflight.mjs`):
  feature close generates or verifies CycloneDX 1.6 / SPDX 2.3 SBOMs from
  pinned lockfiles (or records explicit `not-applicable`), adds an offline
  61-rule Semgrep default pack across 8 languages, introduces Trivy `cap.iac`
  scanning for infrastructure files, and restricts blocking Semgrep/Trivy
  findings to newly introduced issues against the feature base commit. Unified
  tool registry feeds `toolchain-preflight.mjs` and onboarding deferrals.
  **Built. Gated. Wired.**
- **Signed Spec addenda, residual acceptance, maintenance slices, and
  one-signature Verify replacement** (`ADR-0095`–`ADR-0101`, `ADR-0110`–`ADR-0112`,
  `spec-addendum.mjs`, `pipeline-state.mjs`, `finish-feature.mjs`):
  - Signed Spec addenda (`specs/<feature>/spec-addendum-<NN>.md`) during
    implementation without reopening the sealed Spec.
  - Signed PO residual-finding acceptance (`approve-residual-acceptance`),
    gate-definition change proof chain (`GS-16/GS-17`, `ADR-0096`),
    maintenance dispatches for pre-existing red checks (`ADR-0097`), and
    one-signature `configure-verify --replace` (`ADR-0100`).
  - Stage-0 fast path (`ADR-0101`, `<= 3` files, `<= 60` lines, `<= 25` lines
    of production logic) and post-review carry-forward rules
    (`ADR-0111`/`ADR-0112`).
  **Built. Gated. Wired.**
- **Portable audit bundles, follow-up proof commits, and bank-audit trail
  completeness** (`ADR-0090`, `audit-bundle.mjs`, `finish-feature.mjs`,
  `critic-packet-release.mjs`, `project-onboarding-v3.mjs`):
  feature close exports Critic reports, SBOMs, gate-change proofs, and
  sanitized discarded/released Critic rounds (`released-rounds.json`) into the
  feature close commit and `audit-bundles/` `evidenceIndex`. Greenfield
  onboarding seeds a create-only zero-dependency `third-party-licenses.json`
  (`{"dependencies": []}`) when absent. **Built. Gated. Wired.**
- **User-owned project routing and approval clarity** (`ADR-0089`, `ADR-0113`–`ADR-0116`,
  `pipeline.user.yaml`, `critical-action-approval-card.mjs`):
  project-local model/effort routing in `pipeline.user.yaml`, plain-language
  approval cards (`signaturePurpose`) on every critical signing prompt, and
  canonical `authoritativeStatus` in `pipeline-state.mjs inspect`.
  **Built. Gated. Wired.**
- **A write-free `browser-verifier` role on three runners** (Candidate 68,
  `c68-d9`, `c68-d13`, `c68-d15`, draft ADR
  `docs/adr/draft-a-write-free-browser-verifier-role.md`, numbered at
  acceptance): a role that checks a browser journey and reports without
  changing files. The dispatch guard knows the role. On Claude and on
  Antigravity each write is confined per call to the report path. Codex gets a
  custom agent with a workspace-write sandbox, so there the report-only write is
  held by the role contract alone, which is weaker. The Antigravity cases ran
  against a fixture; a host fact (the child's prompt source) is unmeasured.
  **Built. Gated. Wired.**
- **Slice bundling and a capped serial depth** (Candidate 68, `c68-d17`):
  slices that write the same file are one slice. The proposal and
  `slice-queue.mjs wave` print the serial depth and the critical path before the
  first dispatch. The cap is 3; `slice-queue.mjs add` refuses a slice that would
  exceed it (`SQ-SERIAL-DEPTH`), and `--max-serial-depth <1-16>` raises it for a
  real provider-before-consumer order. A briefing for a non-first member of a
  bundle is not yet admitted. **Built. Gated.**
- **A design size budget that scales with complexity** (Candidate 68,
  `c68-d18`, `design-size-budget.mjs`): a read-only command prints an advisory
  size budget before the PRD and Spec are written, and `present-plan` shows an
  advisory line. The budget grows with the feature's complexity, is never a
  fixed cap and never refuses. The constants are provisional. **Built. Gated.
  Wired.**
- **The Codex sandbox route on WSL and an early Critic route probe** (Candidate
  68, `c68-d4`, draft ADR
  `docs/adr/draft-codex-strong-sandbox-runtime.md`, numbered at acceptance): the
  Codex sandbox preflight payload now has a writable temporary directory, so the
  intermediate route becomes selectable on a merged-`/usr` Linux. The strong
  level reads the platform runtime through Codex's own `minimal` entry. The
  Critic route is tried at session start. A real strong receipt was measured on
  the WSL PC with the preflight, not in a consumer run. **Built. Gated. Wired.**
- **A production-only contract-bypass ratchet per module** (Candidate 68,
  `c68-d10`, `c68-d14`): the architecture check counts imports that bypass a
  module contract and the count may not grow. Only production imports trip it;
  test imports stay report-only (ADR-0109). A last-segment name wildcard is
  admitted in `ownedPaths`. The split of `pipeline-core-lib` into domain modules
  is deferred. **Built. Gated.**
- **Hardening for a worktree the Pipeline created itself on Windows**
  (Candidate 68, `c68-d9`, `c68-d13`, `c68-d15`, draft ADR
  `docs/adr/draft-the-pipeline-hardens-its-own-goldfish-worktree.md`): a pure,
  tested four-condition predicate and a repair for the `project` folder of a
  registered Goldfish worktree, with an Antigravity worktree record and an
  armed-dispatch binding. The native `invoke_subagent` route probably arms no
  operation. Nothing ran on Windows. **Built. Gated.**
- **Declared generated paths and one Verify per close** (Candidates 66, 67,
  ADR-0122, ADR-0124, `c66-wp9`, `c66-tj2`, `c66-tf3b`, `c67-tc2`,
  `c67-tc2w`): a dispatch package may declare generated paths; a declared
  generated path is not a dirty baseline and one build-last step regenerates it.
  The calibration key `productPaths` declares the product set, and a
  product-set-identical follower reuses the Verify with stored provenance. The
  Critic diagnostic is derived from a same-candidate Verify receipt instead of a
  second suite run. **Built. Gated. Wired.**
- **A Pipeline-owned Codex rules file for read-only verbs** (Candidate 67B,
  `c67b-ta2b`, ADR-0125): after a written Codex receipt the attestation host
  writes one `rules/agent-pipeline.rules` under the Codex home. It has ten closed
  read-only verbs. A generated file loads in the local `codex execpolicy
  check`. That a live Codex session reads it is not proven, and uninstall does
  not remove it. **Built. Gated. Wired.**
- **Usage-ledger timeline and per-bucket tokens** (Candidate 66, `c66-wp1`,
  `c66-tg`, `c66-tg2`): the timeline classifies signature waits and agent-side
  stalls, classifies subagents by their recorded agent type and reports tokens
  per bucket and per phase. **Built. Gated.**
- **Slim `mini` profile & closed-schema Critic binding** (C80–C87): drops the
  arbitrary line/file cap while keeping direct Elephant commits (`M1`),
  single-turn Ed25519 design approval, low-risk Critic skip (`M2`), non-blocking
  multi-module advisory, and closed 8-key `mini-direct-build` Critic binding
  (`taskId: mini-direct-<featureId>`, `assurance: orchestrator-attested`).
  **Built. Gated. Wired. Exercised.**
- **PO-terminal-only global `runner-uninstall.mjs`** (C80): global uninstall for
  Antigravity, Claude Code, and Codex with updated `SETUP.md` and `--help`.
  **Built. Gated. Wired.**
- **ADR-draft binding, browser-verifier close gate, live verdict validation, and
  `wave-check`** (C80–C87): binds ADR proposals into design approval, requires
  `browser-verifier` evidence or explicit open-check on web-UI closes, validates
  Critic verdict JSON live in hooks, narrows `.claude` exemptions to an explicit
  allowlist, enables `audit-proof-followup`, surfaces threat-model risk
  acceptances verbatim, and adds atomic `slice-queue.mjs wave-check`.
  **Built. Gated. Wired. Exercised.**
- **Compact signing CLI, Codex parallel wave queue, 1-page auditor summary, and
  system-Chromium fallback** (C88–C92): adds compact `sign --request` CLI alias
  and single-line non-eval copy-safe renderer; disjoint-scope parallel wave
  queue and `prepare-wave` CLI for Codex dispatches; 1-page auditor summary in
  audit-bundle README, close checklist, and start-screen restore prompt;
  built-in `--smoke-dir` probe and system-Chromium fallback for
  `browser-evidence-preflight.mjs`; line-shift-resilient `contentFingerprint`
  matching for security-triage receipts; minor-finding clearing and fresh
  post-close quality snapshot on `feature`/`epic` closes; bundled Critic
  lineage+export+evidence commits; and `telemetry/costs.md` portable seeding.
  **Built. Gated. Wired. Exercised.**
- **Mini-profile PO Critic waiver and express plan preparation** (`ADR-0129`,
  `ADR-0130`): adds active `miniCriticChoice` stop and `--waive-mini-critic`
  close flow for `mini` critical surfaces with a closed 7-key `po-waived-mini`
  disposition bound inside the single final acceptance signature, end-to-end
  `waived-by-po-mini` push parity, `CLOSE-MINI-WAIVER-UNVERIFIED`, and
  `src/hooks/` app-source false-positive cleanup (`critic-skip-decision.mjs`);
  and adds one-input `prepare-mini-plan.mjs` (`lib/mini-express-plan.mjs`),
  `approve-plan ... --enter-implementation` for `mini`, pre-signature follow-up
  architecture validation (`architecture-design-followup.mjs`), `mini` additive
  `ownedPaths` growth + `planPath` scope inheritance, and single-signature
  adopted-repo additive materialization preserving `architecture/baseline.json`.
  **Built. Gated. Wired. Exercised.**
- **Automated one-shot close, Critic backfill, lightweight `mini` bundles, and
  mechanical pre-stamp gates** (C95–C101): automates `finish-feature --one-shot`
  end-to-end through `closed-local` (`autoCommit: true` default with
  `--no-auto-commit`/`--stage` opt-out, push-ready Verify/security evidence
  refresh, and `PUSH-FEATURE-CLOSE-INCOMPLETE`), adds `--range-gap-backfill`
  Critic backfill with descendant Verify evidence admission, emits a
  lightweight `audit-bundles/<feature>/<commit>/README.md` (no `manifest.json`)
  on low-risk/waived `mini` closes (`C101-F`), and enforces 6 mechanical
  pre-stamp gates in `scripts/stamp-candidate.mjs` plus `kernel-closure` in
  `scripts/post-sitting-checks.mjs` and Rule #5 in `AGENTS.md` (`C100-3`).
  **Built. Gated. Wired. Exercised.**

### Changed

- **Self-repository modularization under the 1,000-line bound** (`ADR-0107`,
  Candidates 33–36): refactored all over-bound files in `plugins/pipeline-core/`
  and `harness/` into layered parts, bringing the repository from 56 upward
  layer imports and dozens of over-bound files to `0` upward edges, `0`
  over-bound non-test files, and `0 / 0` boundary exceptions. **Built. Gated.**
- **Human-only uninstall and critical-action boundaries** (`guard-lifecycle-ready`,
  `po-human-approval.mjs`, `finish-feature.mjs`): `project-uninstall.mjs
  apply/resume`, runner plugin uninstall/disable commands, and
  `agent-pipeline.activation-*` git config mutations are unconditionally
  human-only across all three runners (`PO-UNINSTALL-HUMAN-ONLY`).
  `po-human-approval` accepts matching quotes around `approve` (`"approve"`,
  `'approve'`) and attaches `awaitSignatureFields` to close signature stops.
  **Built. Gated. Wired.**
- **One human act per signature, expiry in local time** (Candidate 66,
  `po-human-approval.mjs`, `critical-action-approval-card.mjs`): the push gate
  and every other command that signs with the passphrase-protected PO key
  (`authorize-critical`, `approve`, `approve-critical`, the signed trust-anchor
  rotation) no longer ask for a typed `approve` before the passphrase; the
  disclosure is printed in full and the passphrase is the human act, as
  `sign-intent` already did (the lost-key recovery, which signs nothing, keeps
  the typed word). The signing cards state the expiry in the machine's local
  time first, with zone and offset, before the unchanged UTC rendering and
  stored value. **Built.**
- **Two signatures at the end of a feature** (Candidate 68, `c68-d1`, draft
  ADR `docs/adr/draft-two-signatures-at-the-end.md`, numbered at acceptance):
  the PO acceptance signature now names the Critic disposition. The separate
  Critic acknowledgement signature and the fold of ADR-0123 are superseded. The
  signing acts are one step, and `render-signing-request` also renders a
  signed Spec addendum. The Antigravity Critic child is bound by the
  host-observed id. A Critic round is still suspended for this sprint by a PO
  decision. **Built. Gated. Wired.**
- **Partial Critic rounds keep their lineage** (Candidates 66, 67, ADR-0120,
  `c66-cd1`, `c66-tf1`, `c66-tf1b`, `c67-tf1c`): a split round with partly
  usable returns finalizes as round 1 and keeps those returns as lineage; an
  unreviewed entry enters the delta scope and keeps the close refused until a
  later passing round covers it. Every partial-round hint names the finalize
  input `acceptPartial`, and `acceptPartial` with no usable return refuses.
  **Built. Gated. Wired.**
- **Refusals and close messages name their cause and repair** (Candidates 66,
  67, `c66-tb`, `c66-cm`, `c66-m1`, `c67-tb2`, `c67-td`, `c68-d13`): a refusal
  of an external critical proof names which of its three causes fired and the
  repair for that cause. Close messages name the real proof and bundle paths, a
  remote-less close says what to do, and open minor findings become backlog
  items. The close lists what is still unproven, including whether a
  test-first record was briefed. **Built. Gated. Wired.**
- **Briefings, start budget and waiting** (Candidates 66 to 68, `c66-wp3`,
  `c66-wp5`, `c66-tc1`, `c67-to1`, `c67-to1w`, `c67-to3`, `c68-d5`): the
  briefing generator bounds check lines, validates a package in one pass and
  prints a package skeleton (`--print-template`); `prepare-dispatch goldfish`
  takes a batch; the Goldfish start budget follows the estimate and counts the
  targeted checks; the waiter's answer names the dispatch's latest recorded
  stop; commit trailers are pre-checked. **Built. Gated. Wired.**
- **Design intake and readiness** (Candidate 66, 68, `c66-dr`, `c66-te1`,
  `c66-f23`, `c68-d8`, ADR-0119, ADR-0121): the readiness course ends after a
  pass unless the documents changed; the readiness reviewer asks about request
  coverage and in-spec contradictions; a product edit with no active feature is
  refused; a `mini` feature has a chat approval route; `present-plan` previews
  the PRD boundary; push threat-model answers go through a sanctioned writer.
  **Built. Gated. Wired.**
- **The signing sentence ends the turn** (Candidate 67, `c67-ts2`): the signing
  sentence is repeated as the final text of the turn, and a hook shows a pending
  signature's `poNow` to the PO. It is proven by unit cases only; that the
  swallowed-output finding is gone is confirmed only in a live signing step.
  **Built. Wired.**
- **The slice queue hands out each slice when its own dependencies landed**
  (Candidate 67, `c67-t27`, `c67-ti2`): `proof-wait` lists the other open PO
  decisions, and `register --commit` gives the running-Goldfish notice.
  **Built. Gated.**
- **Documentation correction batches** (Candidates 66, 67F): the documents that
  the T7 reader review named were corrected in two batches. Setup step 0 now
  holds the full consent copy and the kickoff contract lives in
  `docs/onboarding-recovery.md`. Because Candidates 68–101 refreshed covered
  Reader inputs across >32 commits, final `0.7.0` qualification starts a fresh
  single-round T7 course on the frozen candidate. **Built.**
- **Signing ceremony, compaction, and cross-OS hardening** (C71–C92, `ADR-0127`,
  `ADR-0128`): retired `proof-wait` in favour of copy-safe POSIX + PowerShell
  (`wsl.exe -d <distro> --`) signing commands with 3 h window & TTL; admitted
  Windows elevated `BUILTIN\Administrators` ownership (`isElevated === true`)
  and chained owner-route self-heal; compacted briefings (~20.7 → ~8.4 KiB) and
  preflight (~15.9 → ~11.0 KiB); cut Critic tokens ~68% / time ~3.3×; converted
  serial-depth cap to advisory; preserved SBOM across rollback & exempted
  `repositoryMode` promotion; added `model-role-bootstrap --non-interactive` and
  Codex child token aggregation; streamlined first-round onboarding defaults
  with quiet unborn bootstrap; closed outside-root `cp`/session-copy and
  recursive `ls` bypasses; disallowed built-in runner Advisor in Critic agents;
  and resolved Node `v26.15.0`, Semgrep parse, and security-snapshot remote
  regressions. **Built. Gated. Wired. Exercised.**
- **Security exceptions, scanner provenance, and start-preflight notices**
  (C99–C101): revoked D109 `NE-2` (`.ssh/config`) and `NE-4` (`.aws/config`)
  passive-read exceptions (`C99-E`), propagated scanner tool versions
  (`semgrep`/`osv-scanner`/`gitleaks`/`trivy`) into v1/v2 security evidence
  (`C101-E`), and surfaced additive `orphanSessionDescriptors`,
  `publicationReadback`, and Claude `commitPolicyNotice` in start preflight
  (`C101-C`). **Built. Gated. Wired.**

### Fixed

- **Mini-profile lifecycle, close commit splitting, adoption paths, and
  range-gap fixes** (Candidates 94–98): forbade pre-signature `mini` ADR
  bindings (`ADR-MINI-BINDING-FORBIDDEN`) and excluded `--discard` records from
  the `mini` close anchor; separated Pipeline setup paths (including
  `.gitignore`, non-executable `project/**`, `backlog/README.md`,
  `.gitleaksignore`, and post-close `audit-bundles/<featureId>/`) in
  `close-commit-split.mjs` with oldest-first `--reverse` /
  `deriveFeatureRoundOneBase` and stdin-closed `finish-feature`; cleared
  greenfield-to-adopted `ARCHITECTURE-DESIGN-RECEIPT-STALE` via
  `isDesignReceiptSupersededByAdoption`; supported legacy pre-C78
  `rigorHistory` epochs and Windows `rigor-lifecycle.mjs` drive-case/CRLF;
  cleaned stale plan fields on close/discard/submit; fixed Windows
  `architecture-adoption.mjs apply` `realpathSync` and Unicode `--rationale`;
  resolved PR-merge-commit `ONESHOT-CRITIC-RANGE-GAP`; and fixed the
  `--range-gap-backfill` Critic deadlock with Antigravity T1 envelope rows.
  **Built. Gated. Wired. Exercised.**
- **Cross-runner follow-up `mini`, ledger, audit-bundle, browser, and `rg`
  fixes** (Candidates 99–101): cleaned closed-feature handovers; fixed
  Antigravity `turnCount`/`toolCallCount`, audit-bundle
  `design-approval`/`browser-verifier`/`critic-high-risk` & close-quality
  ordering, Round-1 pre-manifest design genesis, `critic-high-risk` Source
  return + freshly-armed `SKILL.md` path + `SYSTEM_MESSAGE` browser-verifier
  briefing, Windows Antigravity `&&` `GUARD-PARSE-UNSUPPORTED`, multi-feature
  `mini-direct-<featureId>` Critic admission + active-feature packet filtering +
  Windows `MIGRATION-GATE-FILE-COMMIT-REQUIRED`, `SDC-AUTHORITY-CAS`
  implementation-entry fix + draft PRD `technical-spec-sha256`/`po-language`
  auto-seal, `extractPlanningSurfacePaths` fence/out-of-scope strip + Class-5
  test skip + `uncoveredTestFilesWarning`, Claude child `tokens`/`steps` +
  Codex rollout linkage, `ONESHOT-PACKAGE-PLAN` for `approved` manifests +
  unbound orphan auto-archive + `mini` `close-quality-snapshot.json`
  `criticStatus` + executed `*-browser-smoke.*` superseding +
  `publication-readback` handover lines, CRLF/`evidence/briefing-*.md`
  discovery, shell-free `--system-browser-smoke`, compact WSL
  `browserCapability` `<700` bytes, negated `rg` exclusion globs, and PO-3A
  admitted `rg` pipeline hint on literal-filename glob refusals.
  **Built. Gated. Wired. Exercised.**
- **Follow-up-feature governance, cross-runner UX, Critic/delta bounds, and
  audit-proof parity** (Candidate 93):
  - Enforced follow-up feature design-gate planning fitness before PO signature
    (`architecture-entry-readiness.mjs`, `pipeline-state-c34-{1,13,14}.mjs`) and
    made Class-5 fitness evaluation comment-safe
    (`architecture-fitness-evaluators.mjs`).
  - Persisted verified Ed25519 `miniPlanApproval` proofs on `State` and
    collected them in `audit-proof-collection.mjs`; cleared `miniPlanApproval`
    across all plan/feature transitions; added `reopen-design` manifest rebind
    hints and `poCommand`; superseded prior valid `mini` manifests cleanly on
    reopen (`feature-package-registration*.mjs`); and admitted cleanly
    `released` historical continuity records (`onboarding-continuity-c34-3.mjs`).
  - Hardened Critic, delta, triage, and close paths: `ONESHOT-CRITIC-RANGE-GAP`
    with prior-closed follow-up lower bound (`finish-feature*.mjs`), surfaced
    `readFindings` on `CDP-REVIEW-ADMISSION` (`critic-dispatch-preflight.mjs`),
    cross-scope context citation tolerance (`critic-split.mjs`), delta feature
    auto-selection excluding `closedFeatures` + `--write-delta-skeleton` shape
    hint (`feature-package-registration*.mjs`), merged push matching in
    `audit-proof-followup.mjs`, compact multi-finding dismissal triage cards +
    open security backlog deduplication (`security-triage-receipt.mjs`,
    `finish-feature-support.mjs`), `de*` locale normalization
    (`critical-action-approval-card.mjs`), confirmed remote push status in
    closed handovers (`close-acceptance-record.mjs`), and safe in-root glob
    tokens in calibrated verify trailing commands for
    `critic-diagnostic-evidence.mjs` (`gate-strength-lane.mjs`).
  - Improved cross-runner diagnostics and ergonomics: workspace-scoped
    Antigravity brain transcript ownership (`agy-native-goldfish.mjs`), 3-hour
    push signature window and 72-column `PUSH-GH-ACCOUNT-NOTICE` wrapping
    (`push-prepare.mjs`), WSL Snap Chromium exclusion with host browser fallback
    in both `browser-evidence-preflight.mjs` and
    `browser-capability-readback.mjs`, WSL PowerShell absolute `node` + fenced
    pre-rendered signing blocks and `win32` wording (`signed-proof-wait.mjs`),
    feature-scoped audit-bundle push requests and `mini-plan-approval` index
    entries (`audit-bundle.mjs`), structured dirty-Verify diagnostics
    (`verify-evidence-producer.mjs`), Codex uncached input token subtraction
    (`usage-ledger-core.mjs`), and `"unverified"` status for zero-edge
    multi-module repositories (`architecture-boundary-check.mjs`).
  **Built. Gated. Wired.**
- **Linked-worktree delivery evidence and self-updating managed hooks:**
  Verify, security scanning, push preparation, and the managed pre-push hook
  resolve their latest evidence through the repository's shared primary
  worktree; the installer verifies managed hooks by marker and digest and
  plans upgrades cleanly instead of misclassifying intact older managed hooks
  as foreign. **Built. Gated. Wired. Exercised.**
- **Codex host-commit authority isolation, Goldfish parallel wave enforcement,
  and WSL Critic routing**
  (Candidates 38, 41, 42, 43): recognized `SubagentStart`-bound Codex native
  workers in EL-01 (`codex-pretool-guard.mjs`), moved orchestrator busy-poll
  state out of `native-goldfish-host-commit/` into `codex-orchestrator-poll/`
  with automatic legacy cleanup (`SDC-AUTHORITY-UNAVAILABLE` fix) and settled-slice
  skipping (`GUARD-ORCHESTRATOR-BUSY-POLL`), enforced
  `FANOUT-GOLDFISH-WAVE-INCOMPLETE` on Codex `wait_agent` (non-Windows) when
  independent ready slices remain unlaunched in `slice-queue.json`, tracked
  split Critic shard launches on Codex `SubagentStart` and `prepare`, added
  WSL2 Critic `fallbackWorkflow` + `split.json` in `prepare-dispatch.mjs`, and
  admitted result-bootstrap commits in Critic lineage transport
  (`FPR-LINEAGE-TRANSPORT`). **Built. Gated. Wired.**
- **Claude Code EL-01 subagent recognition, Antigravity Windows timeout
  headroom, design-review clarity, and CLI `--help`**
  (Candidates 39, 41, 42, 43): centralized `win32` drive-letter normalization
  (`path-spelling.mjs`), hardened Windows `project/` and runtime ACLs with
  bounded `WIN-AUTH-OPEN` retry, raised Antigravity `PreToolUse` timeout to
  45s / 21s lifecycle guard cap (`hooks.json`, `antigravity-pretool-guard.mjs`),
  recognized Claude host-authenticated `agent_id`/`goldfish-*` subagents in
  `guard-el01-tripwire.mjs` even without `/subagents/` transcript paths while
  keeping parent orchestrator and `PIPELINE_SUBAGENT_CALL=0` unbound workers
  blocked, auto-filled `Ruleset-SHA` in `prepare-dispatch.mjs design-review`,
  steered `DISPATCH-NO-RULESET-SHA` and `GUARD-DEVPLAN-SHELL` away from
  unneeded PO overrides in `draft`, warned on `ADOPTION-CLASS9-SCOPE-GAP` in
  `architecture-adoption.mjs prepare`, added exit-0 `--help`/`-h` to six core
  CLIs (`security-scan`, `audit-index`, `slice-queue`,
  `codex-native-dispatch-prepare`, `critic-dispatch-preflight`, `create-adr`),
  enforced both PascalCase and snake_case keys in `define_subagent` Critic
  hardening, admitted `node -c` syntax checks, `rg --sort`/`--sortr` closed
  sort keys, `prepare-dispatch.mjs design-review` in `draft`, and
  `prepare-dispatch.mjs critic --guardrail` past `GUARD-GATE-STRENGTH-SHELL`,
  and surfaced exact schema details on `CRITIC-VERDICT-JSON-REQUIRED`.
  **Built. Gated. Wired.**
- **Greenfield architecture-map currency vs. design materialization deadlock,
  case-aware planning surface discovery, systemic cross-runner hook timeouts,
  and Windows plugin snapshot performance**
  (Candidates 44, 45):
  - Discovered case-preserving custom module/scope roots (`Source/`, `Tools/`,
    `Content/`, `Documentation/`, etc.) from `architecture/fitness-model.json`,
    `architecture/adoption-state.json`, and `architecture/map/` in
    `deriveArchitecturePlanningSurface`, and moved
    `ARCHITECTURE-PLAN-SURFACE-MISSING` refusal into `submit-plan` before PO
    signing (`pipeline-state-c34-1.mjs`, `architecture-entry-readiness.mjs`).
  - Resolved the greenfield Catch-22 between AC-18 map currency (`D208`) and
    sealed design materialization (`CGF-09`): initial greenfield implementation
    of pending declared `publicContracts` (absent at materialization
    `mapCommit`, intact `design-materialization.json`, feature not yet closed at
    `contractCommit`) is covered in `architecture-push-currency.mjs`; post-close
    Feature 2+ edits enforce updating a sanctioned `## Contract Notes` section
    below the byte-sealed structural design header in `architecture/map/<mod>.md`
    (with deterministically regenerated `overview.html`), preserved across K-13
    additive extensions and `reopen-design` (`architecture-design.mjs`,
    `guard-devplan-policy.mjs`).
  - Eliminated redundant per-file `realpathSync`/`lstatSync` calls in
    `snapshotPhysicalPluginRoot` (`public-core-observation.mjs`) while retaining
    directory stability, `O_NOFOLLOW`, hardlink, and TOCTOU swap checks;
    harmonized hook timeouts across all three runners (`hooks.json` Antigravity
    PreToolUse `45s -> 120s` / `guard-dispatch.mjs capMs 22s -> 90s` /
    `guard-push.mjs 16s -> 30s`; `codex-hooks.json` `spawn_agent`
    `guard-dispatch.mjs 3s -> 120s`; Claude `hooks/hooks.json` `guard-push.mjs
    10s -> 30s` and write guards `10s -> 20s`; all 3s cold-start hints raised to
    `10s–15s`) and regenerated `docs/enforcement.md`.
  - Added exit-0 `--help`/`-h` to seven additional CLIs (`architecture-fitness`,
    `architecture-measure`, `bind-adr-proposals`, `project-uninstall`,
    `proof-wait`, `toolchain-defer`, `scratch-sweep`).
  - Resolved dated spec-directory rejection in Critic carry-forward and
    evidence-only classification (`VEP-CVL-CARRY-CONTENT-CHANGED` on
    `continuity-result-bootstrap` commits writing `specs/<dated-dir>/result.md`)
    via `featureBoundDirectoryIds` across `critic-evidence-carry.mjs`,
    `critic-course-admission.mjs`, `critic-verify-lifecycle.mjs`,
    `feature-package-registration.mjs`, and `critic-dispatch-carry-read.mjs`,
    and cached `discoverCoursesAtHead` per `(repoRoot, head)` to prevent
    repeated multi-minute `specs/` course scans during `deriveCriticAddenda`
    (Candidate 46).
  - Enforced Claude Code `proof-wait.mjs` signing-command visibility and
    background execution (`GUARD-PROOF-WAIT-COMMAND-NOT-SHOWN` /
    `GUARD-PROOF-WAIT-FOREGROUND`), surfaced pre-commit override preparation
    metadata with direct Ed25519 proof auto-import (Candidate 47), carried
    `verify-replacement` proofs in `audit-bundle.mjs` and Critic carry-forward,
    hardened `.git/hooks/` write protection (`GUARD-CONTROLPLANE-WRITE`),
    excluded prior close addenda/`result.md`/`audit-bundles` in
    `RETAINED_PATTERNS`, validated `configure-verify` against Node 24 bare
    directories and `--root` (Candidate 48), disambiguated identical/attested
    `scratch/` briefing copies in `projectCloseDispatches` (`durable-evidence.mjs`),
    kept `critic-evidence-carry.mjs` strictly inside `critic-dispatch-preflight`'s
    read-only import closure, and added new-branch regular-push guidance on `GG-01`
    (`--force-with-lease`) refusals (Candidate 49); closed the 8 C37
    review-quality/wave modules in `NEVER_LIFTABLE_KERNEL_PATHS` + threat model
    and resolved the `SCF-RANGE-ALREADY-ADMITTED` deadlock for released delta
    rounds or re-admissions whose `preflightSha256`/`splitSha256` changed
    (Candidate 50).
  - **Wave 1 & Wave 2 Alfred polish, cross-platform smoke CI, and live consumer
    hotfixes** (Candidates 51–58): included CycloneDX/SPDX SBOM artifacts in
    `audit-pack.mjs`, added `restoreAction` on `po-authority-decision-apply`,
    added `GIT_CEILING_DIRECTORIES` and checkout tripwire to `full-verify.mjs`,
    documented K-13 follow-up epics in `docs/usage.md`, added read idioms to
    `dispatch-briefing-build.mjs`, introduced Windows ACL assess-before-harden,
    narrow `scratch-sweep.mjs --remove`, `dispatch-checks-not-in-verify` close
    notice, [ADR-0117](docs/adr/0117-po-trust-anchor-rotation.md)
    `po-human-approval.mjs rotate-trust-anchor` with audit trail, and the 3-OS
    GitHub Actions smoke workflow (`.github/workflows/cross-platform-smoke.yml`);
    resolved dated spec-folder `result.md` splits (`CLOSE-AUDIT-RESULT`) at
    bootstrap and close (Candidate 54); and in Candidate 55 resolved
    `.gemini/antigravity/` + quoted/PowerShell `usage-ledger.mjs` read
    false-positives (`AGY-NATIVE-BRAIN-WRITE`), added a bounded `180s`
    (`--timeout`) timeout to `capture-evidence`, auto-discarded strictly
    untracked consumed `project/resume-hint.json` before `verify-candidate`,
    auto-inferred `runner: "antigravity"` for Antigravity native model aliases
    in `dispatch-briefing.mjs`, added V4 neutral `project/pipeline.yaml`
    support in `critic-required-guardrails.mjs` and
    `critic-packet-governance.mjs` (`CDP-MANIFEST`), allowed
    `write-cleanup-receipt` and `finish-feature --one-shot` to retry
    `cleanup-complete` when `cleanup.status === "uncertain"`
    (`CLOSE-CLEANUP-PHASE`), added soft modular slicing/parallel-wave guidance
    across all three runners, tightened draft/readiness ADR guidance plus
    non-blocking `no-project-adrs-recorded` close notice, fixed 4 stale
    `guard-lifecycle-ready.test.mjs` pins, and synced
    `templates/prompts/critic-review.md`; and in Candidate 56 completed a
    systemic Windows private-directory ACL hardening sweep across Critic,
    Verify, and State paths (`repairOwnedWindowsPrivateDirectory`,
    `controlRootFor`, `critic-generic-batch` `transaction.lock`/self-heal/
    `CGB-PHYSICAL` diagnostics/portable `directory-fsync`,
    `ensureBootstrapPrivateDirectory`, `ensureCaseMigrationDirectory`,
    `verify-evidence-producer` `mkdirPrivate`, and `critic-packet-release`
    `releasedDir`); and in Candidate 57 scoped profile selection per feature
    after `close-feature` (allowing post-close `mini`/`feature`/`epic` choice at
    first `submit-plan` while keeping `PROFILE-CHANGE-REQUIRES-PO` active on
    initial onboarding and within every active feature once bound), fixed
    single-ceremony `po-authority-acknowledge --profile` on fresh unacknowledged
    PRDs (appending `PRD_ACKNOWLEDGEMENT_MARKER` with clean pre-State drift
    rollback), and surfaced bounded diagnostic details on all remaining bare
    `CGB-PHYSICAL` throw sites (`invoke()`, `actualPacket()`, lock release,
    `assertNamespace()`); and in Candidate 58 skipped Git LFS smudge
    (`GIT_LFS_SKIP_SMUDGE: "1"`), raised packet/batch Git timeouts (`60s`
    default, `120s` fetch/checkout, `30s` generic batch), enabled repo-local
    `core.longpaths=true` on `win32` inside disposable Critic checkouts, and
    cleaned up orphaned half-built `<packetId>` directories when
    `prepareCandidatePacket` fails before publishing `state.json`; and in
    Candidate 59 enabled cross-version reinstall after `project-uninstall`
    (checking the uninstall journal first, upgrading older V3
    `pipeline.user.yaml` contracts under user-setting preservation, breaking the
    `runner-profile-migration-v3` / `plan-source-recovery` deadlock, creating
    newly added enabled-runner runtime targets absent on disk, surfacing
    read-only `plan-reinstall` / retirement-`inspect` `nextAction` from
    `pipeline-start-preflight`, and re-enrolling governance during
    `apply-reinstall`) plus direct Ed25519 signature approval for follow-up
    `mini`-profile features in global `signature` repositories
    (`pipeline.mini-plan-approval-request.v1` via `present-plan` →
    `po-human-approval.mjs sign-intent` → `approve-plan
    --mini-plan-approval-request`, admitted in `sanctioned-args-scripts.mjs`
    without needing an onboarding bootstrap checkpoint or Advisor/Design Review);
    and in Candidate 60 completed end-to-end follow-up `mini`-profile lifecycle
    support on materialized signature repositories (Antigravity PO-gate allowlist
    for `--mini-plan-approval-request`, signed `mini` recognition in
    `signedDesignApprovalOf`, intact closed-predecessor materialization
    inheritance in `inspectArchitectureDesign`, unified `.github/` + dynamic
    planning-surface extraction across `architecture-entry-readiness.mjs` and
    `guard/entry-gates.mjs`, and `registerFeaturePackage` + `--add-*` support
    for approved `mini` `v8` features via immutable `mini-plan-approval-<sha>.json`),
    switched `critic-packet-preflight.mjs` disposable checkouts to shallow
    uncompressed `--depth=1` fetches over `file://` URL (eliminating 120s
    timeouts on large packed binary repositories without remotes or alternates),
    and resolved all 14 red C58 Full Verify suites; and in Candidate 61 broke
    the Catch-22 between pre-commit GS-1 (`pipeline.user.yaml`) and
    `po-human-approval.mjs sign-intent` (`PO-SIGN-APPROVAL-MODE-UNCOMMITTED`) by
    exempting only verified indexed GS-1 HGO overrides whose `eligiblePaths`
    include `pipeline.user.yaml` (`isPipelineUserYamlOverrideIntent`) while
    keeping all other uncommitted-mode signing refused before prompt/spawn; and
    in Candidate 62 added automatic disk-hygiene cleanup for Antigravity
    subagent worktrees and temporary clones (mandatory post-integration
    `manage_subagents(Action: "kill")` + temporary clone-hygiene guidance in
    `antigravity-native-dispatch.md`, `prepare-dispatch.mjs`, and
    `agy-native-integrate.mjs`; automatic >24h clean Antigravity subagent
    worktree retirement in `runBootstrapWorktreeSweep` via
    `session-cleanup-recovery.mjs`; `--agy-worktrees <hours>` and
    `--keep-conversation <id>` in `scripts/clean-test-leftovers.mjs`;
    `sweepRepoScratch` in `scripts/clean-repo-scratch.mjs`; green throwaway
    clone auto-removal + >24h scratch/worktree sweep in `scripts/full-verify.mjs`;
    and default ephemeral worker clone/home removal in `scripts/run-parallel.mjs`
    with `--keep-clones` opt-out); and in Candidate 63 resolved WSL2 VM reboot
    `stat.dev` drift in onboarding intake scope resolution by hashing only
    reboot-stable `{ path, ino }` in `resolveOnboardingIntakeScope`
    (`lib/codex-onboarding-runtime.mjs`) plus a fail-closed prior-scope read
    fallback over mode-`0700` non-symlink `<legacy>/scopes/<sha256>` directories
    in `resolveIntakeCheckpointPaths` (`lib/onboarding-continuity-c34-7.mjs`,
    `INTAKE-CHECKPOINT-AMBIGUOUS` on >1 matches), scoped
    `intakeProfile !== initial.intakeProfile` in `inspectSelectedPlanProfile`
    (`scripts/pipeline-state-c34-5.mjs`) to `!hasClosedFeature`, and sorted
    blocking findings ahead of legacy/advisory notices before `.slice(0, 6)` in
    `composeArchitectureDecisionContinuity`
    (`lib/architecture-decision-continuity.mjs`); and in Candidate 64 populated
    `eligiblePaths` in `eligibility()` (`lib/human-guard-override-c34-3-core.mjs`)
    from validated `toolInput.pipelineCommitScope.protectedPaths` on `git commit`
    requests carrying `pipeline.pre-commit-protected-scope.v1` (fail-closed on
    hard-/cross-boundary paths), completing the C61 pre-commit GS-1 `sign-intent`
    exemption, PO disclosure path display, and Layer-1 capability coverage; and
    in Candidate 65 synced `config/runner-capabilities.json` row 11 with the
    compact `happy-path.md` table, updated the G20-45 signature-mode
    `present-plan` fixture in
    `plan-submission-must-not-require-separate-po-approval.test.mjs`, and
    compared root project names case-insensitively on `win32`/`darwin` in
    `lib/project-calibration-identity.mjs` while keeping genuine aliases and
    `linux` casing refused with `PCI-ALIAS-REFUSED`.
  **Built. Gated. Wired. Exercised** (Round 9 greenfields across Claude Code,
  Codex, and Antigravity Desktop Windows + live consumer closes).
- **Brownfield V2-to-V3 vendor-sync deadlock and concurrent-stop livelock**
  (Candidates 38, 40): `project-authority-migration.mjs vendor-sync`
  auto-configures `/plugins/pipeline-core/` in `<commonGitDir>/info/exclude`
  without touching tracked `.gitignore`; concurrent stop outcomes are memoized
  with per-PID jitter; scaffold `architecture/map/inventory.json` transitions
  from `design-pending` to `designed` upon materialization.
  **Built. Gated. Wired.**
- **A Git worktree finds the private state, and Windows onboarding is gentler**
  (Candidate 68, `c68-s1`, `c68-d3`): every private-state path from a working
  tree now resolves through the Git common directory, so a linked worktree
  finds the same private state as its primary checkout. The private root of a
  worktree is judged against its primary checkout. Onboarding sets
  `core.longpaths` on Windows and the start preflight reports it. A transient
  native open failure (`WIN-AUTH-OPEN`) is retried once, and the Windows rights
  steps are bundled into one PO step. The Windows cases are pinned through
  injected seams on Linux. Nothing here ran on Windows. **Built. Gated.**
- **The onboarding scaffold commit passes the stage-0 bound again**
  (Candidate 68, `c68-d11`, `c68-d12`, ADR-0101): the commit-time check exempts
  exactly the files an onboarding writes (`AGENTS.md`, `CLAUDE.md`,
  `GEMINI.md`, `architecture/**`, `pipeline.user.yaml`,
  the consumer Verify script under `project/`, `README.md`, `VERSION` and the other
  scaffold files, read from the onboarding's own constants). Product code stays
  bounded and the edit tripwire is unchanged. A profile change is admitted after
  `reopen-design`. **Built. Gated. Wired.**
- **Critic admission, briefing and delta-round defects of the 2026-11-27
  greenfield runs** (Candidate 68, `c68-d4`, `c68-d11`, `c68-s7`, Candidate
  67C S3, Candidate 66 `c66-cd1`, `c66-cd3`, `c66-wp7`, `c66-wp8`): the Critic
  course history passes over a legacy `candidate-evidence` entry outside
  `evidence/` and names its refusal code; Critic task ids are limited to the
  reviewed range; dispatch records and `project/pipeline-state.json` are no
  longer counted as source in delta-round bindings; the delta round gets one
  driver; the preflight refuses before dispatch when a Goldfish commit has no
  authorship record or a named evidence file is missing; a merge routes an
  unusable child by its cause. **Built. Gated.**
- **Guard false alarms and shell-grammar gaps** (Candidate 68, `c68-d2`,
  `c68-d5`; Candidate 66, `c66-g1b`, `c66-tb`): four read-only forms no longer
  raise false alarms (control-plane script scan, protected test paths, verify
  journal, `git` forms); `git checkout -b` is admitted; the model-identity read
  is named; `git log` escapes are admitted; a wildcard `git add` is refused
  (`GG-23`); the proof-wait guard re-reads the transcript. Read-only `git apply`
  forms are admitted and repeat grammar refusals print the admitted shapes.
  **Built. Gated. Wired.**
- **Security and Verify measurement fixes** (Candidate 68, `c68-d6`; Candidate
  67E; Candidate 66, `c66-th`): Verify's own security outputs no longer cause
  drift; a medium DOM-sink finding needs a triage receipt; gitleaks names a
  repair per hit; security evidence carries no absolute working directory and a
  skipped tool reads `skipped`; the `osv-scanner` adapter now has the same
  64 MiB output bound as Semgrep, so a report over 1 MiB no longer ends the
  scan with `ENOBUFS`. **Built. Gated.**
- **Repeat and retire routes of native Goldfish dispatches** (Candidates 67,
  67C, `c67-tn1b`, `c67-tn1e`, `c67-tn2`, `c67c-s1`; Candidate 66, `c66-tl`,
  `c66-tm`, `c66-tk`): a repeated `goldfish-host-commit-recover apply` answers
  `already-recovered` again; the native terminal routes (cancel `--started`,
  take-over, recover apply) retire the dispatch's armed registry member in the
  same call; a settled member and an owner-less settled record each have a
  retire route; a registry lock whose owner is gone is retired by the briefing
  build, and a live holder is waited for instead of refused; a transient consent
  lock is no foreign path in a host commit. The Antigravity terminal routes are
  not built. **Built. Gated.**
- **Usage ledger and plan-phase fixes** (Candidate 68, `c68-d6`, `c68-d8`;
  Candidate 66, `c66-te2`): the usage ledger classifies in-turn signature waits
  and reads the Antigravity model; a Spec with unfilled double-curly template
  markers is refused at plan submission; the fitness check passes with
  unavailable history classes. **Built. Gated.**

## [0.6.2] — 2026-09-17

This released-source record accumulates what landed on `nova` since `0.6.1`
and states, per item, what is proven and what is not. Status
words are load-bearing: **built** means committed with tests green by hand;
**gated** means those tests run in the verify gate; **wired** means a hook is
registered and fires; **exercised** means run against the real thing at least
once.

### Added

- **Antigravity Ed25519 signature proof consumption**
  (`plugins/pipeline-core/hooks/antigravity-pretool-guard.mjs`, 50 tests): the
  Antigravity `PreToolUse` guard admits `pipeline-state approve-push` when an
  external `--proof` argument is supplied, allowing autonomous agent
  consumption of human-authorized Ed25519 push signatures without triggering
  anti-self-approval denials (ADR-0061).
- **Sprint Nova Epic reader-review binding (Doku-Paket D)**
  (`specs/sprint-nova-epic/evidence/reader-review/`): formal Phase 1, Phase 2,
  and disposition records filed and machine-verified via
  `check-doc-reader-binding.mjs` against the sprint documentation set.
- **Orchestrator-added file disclosure support**
  (`plugins/pipeline-core/scripts/dispatch-authorship-verify.mjs`,
  `templates/prompts/goldfish-task.md`): `dispatch-authorship-verify.mjs`
  admits an optional `orchestratorAddedFiles` array in dispatch records,
  permitting dispatches to disclose intentional orchestrator scaffolding
  files without triggering authorship mismatch failures.
- **Pipelined read lexical containment hardening**
  (`plugins/pipeline-core/hooks/guard-command-grammar.mjs`,
  `plugins/pipeline-core/hooks/guard-lifecycle-ready.mjs`, 252 tests): closed
  the lexical containment gap for `rg | rg` and `rg | head` pipelines by
  resolving symlinks and checking realpath boundaries against project root and
  session-derived extra roots.
- **Parallel-dispatch slicing nudge** (`plugins/pipeline-core/hooks/guard-slicing.mjs`,
  42 tests): a `PreToolUse` advisory that, after three consecutive
  single-dispatch turns or a `TodoWrite` batch of three or more pending items,
  delivers a non-blocking `additionalContext` nudge toward parallel slicing.
  Fan-out is recognized for Claude Code (`Task`/`Agent` grouped by transcript
  `message.id`, `Workflow` by script), for Antigravity (`invoke_subagent`
  with two or more `Subagents`), and is deliberately silent on Codex, whose
  guard adapter admits no dispatch tool at all — pinned by test. Design:
  `docs/adr/0080-parallel-dispatch-slicing-enforcement.md`, two T1 rounds,
  accepted by the PO on 2026-09-06.
  **Built. Gated** (registered in `verify.mjs` under a PO signature,
  `eecb4273`; the inventory obligation that registration created is met in
  `ec0b158c`). **Not wired** (`hooks.json` is kernel-protected; attended step
  pending). Whether a non-blocking nudge changes behaviour is unmeasured by
  design — the ledger it writes is the instrument for that.
- **The delivery channel behind it is proven.** A `PreToolUse` hook's exit-0
  `hookSpecificOutput.additionalContext` reaches the model on Claude Code
  2.1.263 — shown live with a negative control, corroborated by a static trace
  of the runner binary, and witnessed independently by a dispatch that had not
  been told about the probe.
- **A selected-Codex-Critic transport with a real consumer**
  (`codex-critic-selected-host.mjs`, `codex-critic-app-server.mjs`,
  `codex-critic-app-server-child.mjs`): the `selected-runner-transport` gate
  previously had a producer and no consumer anywhere in the repository. Built
  as an in-process bridge mirroring the working advisory precedent. **Built.
  Not exercised** against a real Codex — the runner's permission classifier
  denies the sandbox spawn, and one T1 review returned three major findings
  (one falsified-receipt defect, fixed in `eb9c477f`; one untested seam; one
  unpinned contract briefing, filed). A second defect was reported from an
  installed copy: the adapter resolved its ruleset three levels above its own
  file — the repository root in a source checkout, nothing at all in an
  installed plugin. Fixed in `b5a181ce`: the ruleset is anchored at the
  executing plugin root, with a regression check against a real installed
  layout (red before, green after).
- **A Critic preflight that enumerates the evidence that exists**
  (`critic-dispatch-preflight.mjs --sweep-evidence <task-id>`): case-
  insensitive, tolerant of date prefixes, across every evidence location
  ADR-0063 names, each hit tagged with its location class. Advisory and
  non-failing. It exists because a dispatcher told a Critic that no RED
  artifact existed for a task when one did, in a directory the search had not
  looked in. Gated (extends an existing suite, 10 checks).
- **`guard-dispatch.mjs` is importable without disarming itself**: its
  top-level hook body is gated by `isDirectInvocation`, and
  `extractWorkflowDispatches`/`extractAntigravityDispatches` are exported for
  reuse. Proven to still refuse when invoked through a symlink — the exact
  2026-08-06 silent-disarm shape.
- **Denial-code accuracy for refused outside-root reads**: a single read with
  the admitted `2>/dev/null` suppressor, and an `&&`-chained outside-root
  read, now report `GUARD-READ-SCOPE-OUTSIDE-ROOT` rather than a redirect or
  parse code. Nothing admitted became refused or vice versa; four negative
  cases pin that.

### Fixed

- **Codex Greenfield handover material is no longer conditional on a resume
  card.** A governed `SessionStart` now surfaces the original, private intake
  checkpoint exactly once when it belongs to the project, including a
  Greenfield's first-session material when no resume card exists. The resume
  card's digest and delivery semantics are unchanged; the material remains
  project-private rather than being written into that card.
- **Prior Codex session transcripts have an explicit, read-only recovery
  route.** `runner-transcript-recovery.mjs list` enumerates all
  metadata-authenticated, prior sessions for the same repository without
  exposing host paths; its targeted `read` command returns only the selected
  matching session's raw JSONL, bounded to 8 MiB. Current, foreign, ambiguous,
  and unknown sessions remain unavailable. `SessionStart` only explains this
  deliberate list-then-read route and never injects a full transcript.
- **Pre-push installation state no longer treats a stale managed hook as
  current.** Startup preflight distinguishes a managed installation whose
  generated hook/implementation points at an older plugin cache from an
  installed-and-current one, without mutating it during observation. The
  sanctioned installer can then upgrade that owned stale installation; absent,
  foreign, and declined-install cases retain their protections.
- **Codex pre-tool test shards no longer inherit the parent process's IPC
  channel.** The shard runner removes inherited fork IPC markers before it
  starts nested lifecycle command-line checks, so their transport is isolated
  from the surrounding worker process.

### Changed

- **Local candidate stamped and green.** Commit `6565190d` carries
  `0.6.1+claude.20260906172530.87af6b6` (Codex and Antigravity manifests
  analogous); the base version stays `0.6.1` by PO decision — the `0.6.2`
  bump belongs to the release, not to this local install test. The full gate
  at `c784a462` is **516/516**, bound exactly, with the security scan bound
  to the same commit; envelope 454.7s at pool concurrency 4 with nothing
  concurrent.
- **Verify gate wall clock 645.7s → 454.9s (−29.5%)** from three lines in
  `SERIAL_LANE_SUITES`. First `project-onboarding-v3-tests` (−25%), shown a
  false positive of the lane sweep — own `mkdtemp` root per case, zero
  `process.cwd()`, two concurrent full instances 164/164 green. Then
  `session-cleanup-binding-tests` and `worktree-lifecycle-tests` (−6%) after
  per-signal assessment with citations and a passed self-race for the larger.
  Same single non-zero suite before and after each. Of the remaining clean
  candidates, one is kept because the evidence-capture tool refuses a
  fixture literal as a host path (filed), and five are unassessed. The lane is
  still 100% of wall clock; its top five are process-global and not evictable
  on this axis.
- **`guard-dispatch.test.mjs` no longer carries a silent-pass hazard**: its
  module-scope import of the hook — which would have reported the whole file
  as one passing test with nothing run, had the entrypoint gate regressed — is
  replaced by a subprocess probe that fails loudly on absence of a success
  marker. The hardening is demonstrated against a reconstructed pre-fix
  fixture, not asserted. The sibling `guard-dispatch-budget.test.mjs` still
  carries the hazard; filed.

### Known and not fixed

- **`guard-dispatch-budget.mjs` is registered and never fires.** Its logic is
  proven correct by direct probe (it resolves `maxTurns: 80`, working cap 65),
  the installed registration carries the corrected matcher, subagent
  transcripts sit exactly where its discriminator looks — and after every
  dispatch of 2026-09-06 its state directory holds no counter and no
  diagnostic log. Working, it would have prevented all four of that day's
  harness truncations. Leading hypothesis: a subagent payload carries the
  parent's `transcript_path`. Needs a payload capture, which needs a
  user-level hook and a restart.
- **Verify optimisation ceiling, measured**: after the eviction, the twelve
  further eligible suites are 17.2% of the gate at most and eight of them
  8.8%; the five largest lane members (52%) are process-global and cannot be
  evicted on caller scoping.

### Process

- Four T1 Critic rounds on the day's guardrail work returned four FAILs, and
  the load-bearing findings were dispatcher-side each time: a Critic briefing
  contaminated with conclusions presented as facts; a false absence claim; an
  instruction to "satisfy" a tripwire that a dispatch correctly read as
  "silence" it; and a dispatch-disclosed quirk relayed onward as settled. Each
  is recorded as a rule in `backlog/evidence/2026-09-06-*`, and one of them
  is now mechanically prevented by the evidence sweep above.
- GIT-03 confirmed by PO decision: commits carry `AI-Assisted: true` and the
  `Dispatch:` trailer only. A session-level instruction asking for provider
  co-author trailers does not apply in this repository.

## [0.6.1] — 2026-09-02

Released. Tag `v0.6.1` and the GitHub Release of the same name both point at
commit `6262d408`, which is the head of `main`. `0.6.1` supersedes the `0.6.0`
candidate below, which was never tagged or published.

Read the *Verification* note at the end of this entry before treating the
release as fully green: the local gate passed on the released commit and CI did
not.

### Added

- An approved feature branch can be rebased again. A new resolver
  (`plugins/pipeline-core/lib/rebase-authority.mjs`) reads lifecycle authority
  from `orig-head` — the branch's true starting point — instead of from the
  half-replayed working tree, which had made `guard-lifecycle-ready` read the
  earlier design state as current and demand a fresh single-use human signature
  after nearly every conflict.
- The authority is narrow and never opt-in: it exists because the repository is
  genuinely mid-rebase from a validly approved starting point, never because a
  session set a flag. A file untouched by a conflict does not become editable,
  and `--edit-todo`, `--exec`, `--skip`, an arbitrary `-c`, shell chaining and
  anything push-shaped stay refused by absence from an allowlist. It states
  `pushAuthority: false` and `remoteAuthority: false` as fields, not omissions.
- Every denial raised during an active rebase names the route forward — the
  conflict surface as data, the read-only diagnostics that reveal it, and the
  exact continuation.
  - **Correction, 2026-09-02.** This entry originally closed with "so a session
    that has never heard of this authority is carried through by the refusals
    themselves". That is true of the refusal *text* and false of the
    *behaviour*, and the claim is withdrawn rather than left standing. In
    `0.6.1` two later checks contradict the authority the resolver grants: the
    writer-owned-State refusal returns without consulting it, and the shell
    admission is a lift rather than a return, so lifecycle readiness still runs
    afterwards — against a conflicted state file that is not valid JSON. A
    rebase whose conflict lands on that file deadlocks. Tracked in `backlog/`
    and fixed after `0.6.1`; the resolver itself was never implicated.

### Fixed

- Git arguments are parsed per subcommand. `git -c core.editor=true rebase
  --continue` had treated `core.editor=true` as a file path, and `git checkout
  --ours -- <path>` had treated the subcommand itself as one.
- A `git rebase --exec` payload can no longer smuggle a write past the guard.
  Payload options were matched by exact literal spelling while git accepts
  unambiguous long-option prefixes, so `git rebase --exe '<write command>'`
  executed and produced no candidate at all. The table is now inverted: the
  *safe* options are enumerated, and an unrecognised long option on a verb with
  no pathspec grammar makes its argument an opaque payload, so an omission costs
  a spurious candidate instead of the gate.
- `applyProjectOnboardingManifestRepair`'s rollback no longer deletes a file it
  does not own. Ownership was decided by inode identity alone, and ext4 reuses a
  freed inode number for the next file created in the same block group; it is
  now bound to the bytes actually written, at every rollback and cleanup site in
  that module.
- `push-init` can satisfy its own chained doc-reconciliation check. It emitted
  the literal `HEAD` as `--candidate` and never emitted `--record-ref`, so both
  resolved to one commit — and a reconciliation record naming a commit cannot
  live inside that commit. `--candidate` is now required and `--record-ref`
  explicit.
- The verify-failure reporter keeps the failing test's own line when it
  truncates, enforces its per-suite byte bound across recovery instead of
  recomputing it afterwards, and no longer inflates that bound by cutting inside
  a multi-byte character.

### Security

- `plugins/pipeline-core/lib/rebase-authority.mjs` is a never-liftable kernel
  path. A maintenance window able to rewrite it could manufacture an authority
  that relieves a lifecycle gate without a human signature.

### Changed

- ADR-0077 records the release flow's self-invalidation: the normative release
  order, gate evidence bound to the test-relevant tree rather than to the
  commit, and the cheap consistency checkers as a fast pre-gate. Recorded as
  decisions and scheduled — not claimed as built.

### Verification

The local gate ran green on the released commit (506 suites, exit 0) with a
CLEAN security scan, and four independent Critic rounds reviewed the work; their
findings registries and claims records are tracked under `backlog/evidence/`.

CI run `33595311782` on `6262d408` failed with three suites red — all three
pass locally, and each is tracked as its own defect in `backlog/items/`:
`guard-lifecycle-ready-tests` (the workflow's synthetic `PATH` has no `true`,
so git cannot start the editor the published continuation names),
`codex-onboarding-capabilities-tests` (the suite's tree snapshot races git's own
background maintenance lock) and `local-worker-supervisor-cli-tests` (`LWSC04`
cancellation under runner load, against a 1s/3s lease window). They are
test-environment and test-timing defects rather than defects in what this
release ships; that distinction is asserted with evidence, not offered as a
reason to disregard them.

This release was pushed to `main` under an explicit repository-admin ruleset
bypass, because `main` requires a passing `verify` status on the pushed commit
while the workflow only runs on a push to `main`, a pull request against it, or
a dispatch — a commit that has never reached a remote ref cannot acquire the
status it needs in order to reach one. `docs/state.md` carries the full record.

## [0.6.0] — 2026-08-30 (release candidate, never published)

This is a source and plugin release candidate only. It does not create a tag,
marketplace publication, GitHub Release, or production-support claim. Final
publication remains contingent on evidence bound to the final candidate.

### Added

- The completed Phoenix product strand is integrated as the delivery-governance
  foundation: candidate-bound evidence and approvals, deterministic checks before
  independent review, recoverable operational records, and typed boundaries for
  external actions.
- The candidate-ready Nova Greenfield Driver leads a fresh directory through
  public structured actions rather than a runner reconstructing internal
  onboarding commands. It supports an existing or new first trust anchor,
  resumable onboarding context, plan approval, real verify setup, and the first
  implementation step.
- The Greenfield contract covers Claude, Codex, and Antigravity. Independently
  scoped delivery packages may run in parallel while retaining the normal
  deterministic-evidence and Critic order.

### Changed

- The product documentation now distinguishes the integrated Phoenix foundation
  from active Nova work. Nova B remains an explicit roadmap, not an implied
  claim that all Nova work or all host-specific assurance is complete.

### Security

- Missing, stale, malformed, skipped, or candidate-mismatched evidence remains
  a typed non-success. Smoother onboarding and delivery sequencing do not waive
  approvals, signatures, deterministic checks, or the release boundary.

> **Note.** Seven tags carry no entry in this file: `v0.5.4`, `v0.5.3`,
> `v0.5.2`, `v0.4.7`, `v0.4.2`, `v0.4.1`, `v0.4.0`. Where recorded, their
> scope lives in `docs/release-0.5.3-readiness.md`,
> `docs/release-0.5.2-readiness.md`, `docs/release-0.4.2-readiness.md`, and
> `docs/release-0.4-readiness.md`. `v0.5.4`, `v0.4.7`, and `v0.4.1` have only
> their tag.

## [0.5.1] — 2026-08-02

### Fixed

- Codex bootstrap now keeps the normal happy path recoverable when the
  persisted PRD and Spec authority differs from the current bound documents.
  It admits only the exact read-only rebind planner for that diagnosed partial
  state, returns a typed planner failure instead of a generic unavailable
  result, and requires the existing digest-bound approval/apply flow before
  the session becomes ready.
- This interim release is rebased on `0.5.0`; its public plugin metadata is
  `0.5.1`. It does not create a tag, marketplace publication, GitHub Release,
  or remote readback by itself.

## [0.5.0] — 2026-08-02

### Added

- Policy-complete security evidence, AI-assisted hardening, finding lifecycle,
  and security readiness now run through the shared Verify gate.
- A portable human-approval path keeps the encrypted Ed25519 private key and
  its passphrase outside the repository. The human normally runs only
  `approve-all` at an actually configured decision gate.
- A concise upgrade guide explains the security delivery and the scope of the
  current CLI approval adapter.

### Changed

- The supported security-release line is now `0.5.x`.

### Security

- Required missing, skipped, stale, or candidate-mismatched evidence now fails
  explicitly instead of producing a green security result.

## [0.4.6] — 2026-07-26

### Fixed

- Fresh Codex folders now reach the digest-bound host Git initialization
  before App-Server readiness is required, preventing a sandbox-only
  App-Server denial from deadlocking repository creation.
- Restarted WSL sessions recognize the exact protected projection of an
  existing physical Git control tree and retain a narrowly parsed read-only
  diagnostic lane while lifecycle writes remain closed.
- The Codex preflight now returns the exact initial lifecycle-inspection action
  together with its WSL host-boundary requirement, so agents no longer
  reconstruct or first run that capability probe in the misleading workspace
  sandbox.
- Restart actions now declare `external-terminal` / `user-copy-only` execution
  and prohibit Codex tool calls; the lifecycle guard returns a targeted
  external-action instruction if an agent nevertheless attempts one.
- Codex Advisor routing now has one explicit productive CLI contract instead
  of an undocumented stdin-only interface, preventing empty-output help/source
  discovery loops before the single bounded consult.
- Codex Advisory now has a 60-second Sol/max primary and one 45-second
  Terra/high fresh fallback, with workspace digests checked before, between,
  and after attempts. Unchanged-workspace exhaustion is reported as
  non-blocking `advisory-unavailable`; mutation remains a hard stop.
- Bootstrap Verify availability checks no longer execute arbitrary entrypoints
  with `--help`; Node gates use syntax-only `node --check`, and other commands
  receive existence-only observation without creating evidence.
- A registered local Codex marketplace is reported as
  `local-development` instead of stale or mismatched. It remains subject to
  the ordinary candidate-bound Verify, Security, PO approval, and readback
  gates before push or release.
- Host-init drift and operational filesystem failures retain their distinct
  typed classifications through durability checks and continuity rollback.
- Critic findings are bound to the candidate diff and directly regressed
  dependencies; fix re-reviews check prior findings without opening recursive
  Critic-of-Critic loops.

The multi-step installation ceremony and confirmation-count tuning remain
owned by the PO in Issue #25, with expiry 2026-08-31; this hotfix does
not broaden lifecycle mutations or delivery authority.

## [0.4.5] — 2026-07-26

### Fixed

- Fresh Codex folders now receive a visible, optional Agent Pipeline offer
  before project work and advance through typed, digest-bound portable-seed,
  kickoff, host Git-initialization, restart, and session-readiness states.
- Post-restart lifecycle guards admit only exact V4 session readiness or the
  narrowly bound host-initialization compatibility receipt; ordinary reads no
  longer deadlock behind an intent mismatch.
- A PO-approved canonical calibration change from `host-managed` to
  `local-only` remains valid after the fresh-root transition and is reported as
  a pre-HEAD local repository without a remote or publication claim.
- Pipeline start reports the loaded plugin version and distinguishes a
  loaded/installed Codex generation mismatch from a repository defect. Refresh
  guidance is runner-specific: Claude Code uses `/reload-plugins`; Codex uses
  `/plugins` followed by `/new`, or an attended App-Server daemon restart after
  an external CLI update.
- Lifecycle remediation commands carry complete, copy-safe argv and do not
  fall back to web or repository searches when a typed local action exists.
- Advisor and Critic host-path time budgets are raised to avoid premature
  retries during otherwise progressing bootstrap and review work.

## [0.4.4] — 2026-07-25

### Fixed

- Fresh Codex workspaces whose host owns empty, read-only `.git`/`.codex`
  controls (and `.agents` when present) now use the explicit
  `fresh-host-managed` onboarding path. It creates only portable
  `pipeline.user.yaml` and `.claude/**` bytes, never chmods or writes reserved
  controls, and returns the bounded
  `host-managed-codex` V3 readback instead of rejecting the workspace.
- The onboarding E2E suite now exercises the host-managed success path and
  invokes its CLI entry points in-process when managed Codex sandboxes reject
  nested Node processes.

## [0.4.3] — 2026-07-25

### Fixed

- Consumer onboarding now distinguishes an empty root, a safe existing-project
  adoption, legacy V0/V1/V2 migration, and a host-owned incompatible control
  layout. Adoption writes only absent Pipeline-owned targets and preserves
  application content plus existing valid Git metadata.
- Adoption recognizes a valid linked-worktree `.git` pointer through a
  read-only Git probe and preserves that pointer unchanged.
- Generated Codex implementor and critic roles carry the required developer
  instructions and are checked against the source role files.
- Fresh onboarding seeds a declared local-only Git lifecycle, while the
  repository freshness helper separately reports local-only, pre-initial-commit,
  and remote-tracked states without a false remote-freshness claim.
- First-binding instructions now require a new Claude or Codex host process;
  Claude plugin reload is documented only as a later refresh operation.

### Added

- A process-level temporary-repository onboarding test exercises the shipped CLI
  for both empty and existing-project roots, including the typed host-layout
  incompatibility result.

### Changed

- Current repository-owned code, documentation, and metadata use the
  source-available Sustainable Use License 1.0 (SUL-1.0). This change applies
  to the current candidate and does not alter the MIT, Apache-2.0, or
  CC-BY-4.0 grants and notices shipped with earlier versions.
- The PO-selected `0.4.0` release candidate now resolves the public `VERSION`
  and both plugin manifests to the same stable version. The two intended
  marketplace resolutions and the remaining release gates are documented in
  [`docs/release-0.4-readiness.md`](docs/release-0.4-readiness.md). This change
  does not create a tag, GitHub Release, marketplace publication, or remote
  readback.
- The PO disposition for the Sentinel/HAW-E implementation is that its tests
  and functionality are complete. Final candidate-bound Verify, Security, and
  independent Critic evidence, plus the separately authorized HAW-E remote
  release/readback sequence, remain required before any release claim.

## [0.2.0] — 2026-07-12

### Added

- Contribution scaffolding (CONTRIBUTING, SECURITY, CODEOWNERS, Code of Conduct, PR/issue templates) and a GitHub Actions CI workflow running the verify gate.
- **Optional Release/Promotion SDLC phase** ([ADR-0033](docs/adr/0033-release-promotion-phase.md)): an adapter-based tail phase from merge to prod — `deploy:test` → test gate (health/smoke evidence) → `promote:prod` (human gate) → `deploy:prod` (build-once-promote) → operate check → evidence + deploy-log entry. Opt-in via a `release` section in the project manifest; zero cost when absent. Covers full test→prod, release-without-server-deploy (OSS tag/publish), and no-deploy shapes alike.
- **Deploy-precedence engine: central deploy policy vs. project manifest, as a new axis** ([ADR-0034](docs/adr/0034-deploy-precedence-central-vs-project.md)): an optional central `deploy-policy.yaml` (discovered via `governance.policies_path`) with three hardness modes (`advisory`/`mandate`/`strict`), enforced primarily server-side (GitHub Environments, branch/tag protection, OIDC) with the repo guard as defense-in-depth. The deploy-policy governance layer pairs the central policy with a project-side deviation path: in `mandate` mode a project may only diverge via a valid, non-expired exception record in `docs/risks.md`; `strict` mode admits none.
- Guardrail `SEC-08` (`guardrails/security.md`): the agent never handles deploy-target credentials (cloud/registry/hosting keys) — only `{oidc, ci-secret, external}` references, never inline values; ambient git-push credentials stay untouched by this rule.
- Guardrail `GIT-08` (`guardrails/git.md`): the standing push approval does NOT cover a deploy-triggering ref — a `promote:prod`-class push to a `human-gate` environment needs its own fresh, artifact-and-environment-bound `deployApproval`.
- New deploy guide [`docs/deploy/README.md`](docs/deploy/README.md): the human-readable front door to the Release/Promotion phase — how to enable it via the manifest `release` section, its degrade shapes, and worked runs.
- New optional `release:` block in `pipeline.user.yaml`/its schema for the Release/Promotion phase configuration — zero cost when omitted.

### Changed

- License changed from MIT to Apache-2.0 for code and CC-BY-4.0 for documentation and prose.
- **Config restructure: model routing per work method (`worktypes`), dispatch tiers only in `models`.** `pipeline.user.yaml` gains a new `worktypes` block — one entry per session profile (`design`/`feature`/`mini`, i.e. design-first/advisor/speed), each with `design_phase`, `execution_phase`, and `advisor`. `models` is reduced to dispatch tiers only: `implement`, `mechanic`, the new `deep` (MP-27), and `review`. The former `models.design` (Elephant/orchestrator) and `models.advisor` keys are removed — a clean break, no prior adopters. `setup.mjs`, `pipeline.user.schema.json`, and `.claude/pipeline.yaml`'s model-routing projection are updated accordingly.

Honest maturity note: v0.2.0, a week and a half of build time, a solo project, multiple dogfooding rounds so far (this release itself was shipped under its own Release/Promotion phase) — feedback welcome.

## [0.1.0] — Initial public snapshot

First shareable snapshot of the Operating Model: role model (PO/Elephant/Goldfish/Critic), two-tier review system (deterministic gates + Critic trigger matrix), session lifecycle, handover canonicalization, project calibration layer, guardrails (`guardrails/`), model/tooling policies (`policies/`), and the `pipeline-core` plugin (git-guard union hook, skills, agents). Details: [`docs/operating-model.md`](docs/operating-model.md).

Honest maturity note: v0.1.0, about a week of build time, a solo project, one dogfooding round so far — feedback welcome.
