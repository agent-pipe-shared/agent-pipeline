# c77-w1-pw — Drop proof-wait background ceremony, 3-hour window, distinct action banners, and pending-signature recovery (ADR-0128 Decision 2; AC-264)

Slice `c77-w1-pw` (item `sprint-alfred-epic.drop-proof-wait`), developed in `scratch/clones/c77-w1-pw` at base `b1fcdcd5d892196ff3fc0c5787995698f3d48800` (clone HEAD `843d5edba8fe045b1cedda5a7b1bc299ef51145b`). Held patch `c77-w1-drop-proof-wait.patch` touches 20 files (986 `wc -l` lines; `git apply --check` exit 0 against repository base `b1fcdcd5d`). Criterion binding: AC-264; `docs/adr/` and Spec unchanged.

## What it changes

- **Section F — Proof-wait stop & guard retirement:**
  - `plugins/pipeline-core/hooks/proof-wait-stop-check.mjs`: `decideStop()` returns `null` (no Stop-hook block, no `.proof-wait-stop-*` marker written).
  - `plugins/pipeline-core/hooks/antigravity-stop-hook.mjs`: removed `PROOF_WAIT_STOP_CHECK` import/spawn and `[pipeline-proof-wait]` stderr block; Antigravity Stop outputs `{}` directly.
  - `plugins/pipeline-core/lib/guard/po-commands.mjs`: `claudeProofWaitVisibilityRefusal()` returns `null` immediately (retires `GUARD-PROOF-WAIT-COMMAND-NOT-SHOWN` and `GUARD-PROOF-WAIT-FOREGROUND`).
  - `plugins/pipeline-core/lib/signed-proof-wait.mjs`, `plugins/pipeline-core/scripts/pipeline-state-c34-11.mjs`, `plugins/pipeline-core/scripts/pipeline-state-c34-13.mjs`, `plugins/pipeline-core/skills/pipeline-start/references/push-approval.md`: updated `poNowSentence`, `awaitSignatureFields`, `WAIT_PAIR`, `signAndWaitBlock`, and `push-approval.md` to hand over `poNow` once verbatim with both POSIX and PowerShell commands (`commands: { posix, windows }`), instruct the session to stop and wait for the PO's chat reply (never launching background `proof-wait.mjs` or asking the PO to paste the proof), and verify the proof file directly once the PO replies. Legacy data field `waitAction` and `reportBackRequired: false` remain on `awaitSignatureFields` for TP-5 compatibility.
- **GF16-9 — Default 3-hour signature window and renewal:**
  - Exported `DEFAULT_SIGNATURE_WINDOW_MS = 3 * 60 * 60 * 1000` in `plugins/pipeline-core/lib/po-approval-proof.mjs`, `plugins/pipeline-core/lib/critical-action-authorization.mjs`, and `plugins/pipeline-core/lib/signed-proof-wait.mjs` (`critical-action-authorization.mjs` also exports `MERGED_EXPIRY_MS = 12 * 3_600_000`, `defaultSignatureExpiresAt()`, and `signatureRenewalHint()`).
  - Raised default `1h` (`3_600_000` / `60 * 60 * 1000`) expiry calculation to `3h` (`3 * 3_600_000` / `3 * 60 * 60 * 1000`) in `verify-replacement.mjs`, `runner-switch.mjs`, `release-preflight-cli.mjs`, `pipeline-state-c34-3.mjs`, `pipeline-state-c34-7.mjs`, and `pipeline-state-c34-12.mjs`.
- **GF16-31 — Distinct action kinds and banners:**
  - `plugins/pipeline-core/lib/signed-proof-wait.mjs`: exported `SIGNATURE_ACTION_KINDS` (`acceptance`, `human-guard-override`, `push`, `plan`, `sbom-override`, `signature`), `inferSignatureActionKind`, and `signatureActionBanner`; `poNowSentence`, `awaitSignatureFields`, and `signAndWaitBlock` carry `actionKind`, `actionBanner`, and `purpose` (`GUARD OVERRIDE SIGNATURE — Authorizes a guard override ONLY (this is NOT product acceptance)` vs `ACCEPTANCE SIGNATURE` vs `PUSH SIGNATURE` vs `PLAN APPROVAL SIGNATURE`).
  - `plugins/pipeline-core/lib/human-guard-override-c34-6-core.mjs`: explicitly passes `actionKind: "human-guard-override"` into `awaitSignatureFields`.
- **GF16-32 — Persistent pending-signature card recovery:**
  - `plugins/pipeline-core/lib/signed-proof-wait.mjs`: extended `readOpenDecisionsForPo(root, { timeZone })` (`readDirPendingCards`) to collect pending `push-challenge`, `design-approval-request`, `scratch/*request-*.json` (without matching proof), and `.git/agent-pipeline/human-guard-overrides/*.json` cards with `kind`, `actionKind`, `actionBanner`, `purpose`, `expiresAt`, `expiryText` (local time first, then UTC), and dual `commands: { posix, windows }`.
  - `plugins/pipeline-core/scripts/pipeline-state-c34-16.mjs` and `pipeline-state-inspect-continuity-drift.test.mjs`: added `pendingSignatures: readOpenDecisionsForPo(dir) ?? []` to `inspect` (`pipeline.inspect.v1`) and registered `"pendingSignatures"` in `ADDITIVE_KEYS`.

## Tests & Verification

- **RED baseline:** Captured in `evidence/c77-w1-pw-red-evidence.txt` before implementation edits; the 4 new ADR-0128 tests failed RED on `b1fcdcd5d` (`GUARD-PROOF-WAIT-COMMAND-NOT-SHOWN` active and missing `DEFAULT_SIGNATURE_WINDOW_MS` / `actionBanner` / `commands`).
- **GREEN on final clone HEAD `843d5edba8fe045b1cedda5a7b1bc299ef51145b`** (all exit `0`, `0` skipped):
  - `plugins/pipeline-core/lib/signed-proof-wait.test.mjs`: 20/20 pass
  - `plugins/pipeline-core/hooks/proof-wait-stop-check.test.mjs`: 23/23 pass
  - `plugins/pipeline-core/scripts/po-human-approval.test.mjs --name "C21F:|ADR-0117"`: 4/4 pass
  - `plugins/pipeline-core/scripts/pipeline-state-inspect-continuity-drift.test.mjs`: 9/9 pass
  - `plugins/pipeline-core/hooks/claude-task-output-scope-posttool.test.mjs`: 7/7 pass
  - `plugins/pipeline-core/hooks/hook-governance-scope.test.mjs`: 9/9 pass
  - `harness/scripts/check-consumer-safe-paths.test.mjs`: 9/9 pass
  - `plugins/pipeline-core/scripts/pipeline-state.test.mjs` (TP-5, unedited): 1/1 pass

## Deliberately not changed / chain-integration follow-ups

- Per `specs/sprint-alfred-epic/plans/c77/build-plan.md` Wave-1/Wave-2 file-disjointness ownership, sibling-owned files were NOT modified (`po-human-approval.test.mjs` owned by `c77-w1-ci`; `push-prepare.mjs` & `push-prepare.test.mjs` by `c77-w1-bugs`; `push-init.mjs` by `c77-w1-slim`; `finish-feature.mjs` & `finish-feature-support.mjs` by `c77-w2-close`), nor were TP-protected files (`pipeline-state.test.mjs` TP-5, `hooks.json` TP-4, `verify-suites.json` TP-13) or `docs/adr/`.
- **Chain-integration follow-ups:** When composing Wave-1/Wave-2 into `c77`, legacy pins/wording in untouched files outside this slice (`push-prepare.mjs`, `push-init.mjs`, `push-init.test.mjs`, `finish-feature.test.mjs`, `pipeline-state-c34-6.mjs`, `po-human-approval.test.mjs` C68/W4E3, `guard-lifecycle-ready.test.mjs`, `plugins/pipeline-core/lib/pins/c75-af-wait-order-adr-decisions-and-status-line-eta.test.mjs`, `plugins/pipeline-core/lib/pins/three-runner-happy-path-with-two-po-approvals.test.mjs`) will need alignment with the retired proof-wait ceremony and 3-hour expiry.
- Full-suite `po-human-approval.test.mjs` (beyond `--name "C21F:|ADR-0117"`) and full repository `npm test` were not run in this slice.
