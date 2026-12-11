# Mini-profile PO Critic waiver and app-source hooks classification

> Agent-Pipeline · Sprint Alfred · as of 2026-12-11

> **Accepted as ADR-0129 on 2026-12-11.** Numbered in the act of acceptance per
> [ADR-0069](0069-adr-numbers-are-allocated-at-acceptance.md) Decision 2. Decided by the PO on
> 2026-12-11 (Option A without concrete duration estimates).

**Status:** accepted (2026-12-11)

**Relates to:** ADR-0056 (push approval mode), ADR-0106 (signed product acceptance),
ADR-0110 (PO Critic exception), ADR-0128 (Candidate 77 decisions),
`docs/adr/draft-two-signatures-at-the-end.md`.

## Context

Under the slim `mini` work profile, low-risk features already close without an independent Critic
(`skipped-mini-low-risk`), while touching `architecture`, `guardrails`, `security`, or calibrated
`criticalZones` forced the full independent Critic cycle (`REVIEW-MINI-CRITICAL-SURFACE-REQUIRED` /
`ONESHOT-CRITIC-PACKET-MISSING`). Two practical friction points appeared in consumer runs:

1. When a human consciously chooses the lightweight `mini` profile and a change touches a flagged
   surface (such as updating an architecture map in a follow-up `mini` feature), the pipeline
   forced a full Critic + fix + delta loop — which can take noticeable time — with no way for the
   PO to consciously opt out while keeping deterministic Verify, Security-Scan, SBOM, and signed
   acceptance intact.
2. `classifyCriticChangedPaths` classified any path segment named `hooks` or `hook` as
   `guardrails: true`, producing false positives on ordinary frontend/application hook directories
   such as `src/hooks/useState.js`.

## Decision

1. **Active PO choice and cryptographically bound Critic waiver in `mini` only:**
   - When `finish-feature.mjs --one-shot` detects no Critic packet for an active `mini` feature
     that touched critical surfaces (`architecture`, `guardrails`, `security`, or calibrated
     `critical-zones`), it stops with `ONESHOT-CRITIC-PACKET-MISSING` and a structured
     `miniCriticChoice` (`schema: "pipeline.mini-critic-choice.v1"`) listing the exact triggered
     surfaces and paths.
   - The agent presents both options to the PO in chat without quoting concrete duration figures
     (only noting neutrally that a full independent Critic cycle can take noticeable time):
     - **Option 1:** run the independent Critic review and any resulting fixes, then rerun with
       `--critic-packet-id <packet-id>`.
     - **Option 2:** close this `mini` feature in one-shot without independent Critic via
       `--waive-mini-critic`, while deterministic candidate Verify, Security-Scan, Security-Triage,
       and SBOM remain mandatory.
   - An agent must never pass `--waive-mini-critic` without the PO actively choosing Option 2 in
     chat. Non-`mini` profiles (`feature`, `epic`) hard-refuse `--waive-mini-critic`
     (`FINISH-MINI-WAIVER-PROFILE`, `CLOSE-MINI-WAIVER-NOT-APPLICABLE`).
2. **Closed-shape waiver disposition bound inside the single final PO acceptance signature:**
   - `lib/close-critic-disposition.mjs` adds a closed 7-key variant of
     `pipeline.close-critic-disposition.v1` with `route: "po-waived-mini"`,
     `reason: "po-waived-mini-critical-surface"`, `profile: "mini"`, sorted `triggers`, bounded
     `triggeredPaths` (cap 12), and `totalTriggeredPaths`. The existing 8-key reduced-assurance
     variant remains strictly unchanged.
   - In `signature` mode, the waiver rides inside the single existing PO feature-acceptance (or
     merged acceptance-and-push) request with no second signature required; the PO's terminal
     signing card prints `"Critic: WAIVED BY PO (mini profile — no independent Critic review ran)"`,
     every triggered surface and path, and the deterministic checks that still ran. In `chat` mode,
     the waiver sentence is named in the acceptance question and recorded in the attribution record.
   - `close-coordinator.mjs` independently re-derives the expected waiver from `miniEligibility`
     and refuses `CLOSE-MINI-WAIVER-UNVERIFIED` unless `acceptedCriticDisposition` proves a
     matching disposition (cryptographically Ed25519-verified in `signature` mode; recorded
     attribution in `chat` mode).
   - A closed waived `mini` feature seals `criticStatus: "waived-by-po-mini"` in
     `final-verification.json` and close outputs (never falsely labelled `skipped-mini-low-risk`);
     `sealedMiniCloseStatus` / `hasSealedMiniLowRiskClose` honor both `skipped-mini-low-risk` and
     `waived-by-po-mini` end to end across `push-prepare`, `guard-push`, and post-close push-setup
     carry-forward.
3. **App-source `hooks/` false-positive cleanup:**
   - `classifyCriticChangedPaths` exempts `hooks`/`hook` segments located beneath standard
     application source roots (`src`, `app`, `client`, `web`, `frontend`, `ui`, `pages`,
     `components`, `features` at index `>= 1`) from `guardrails: true`, unless any segment names a
     guard/hook indicator (`guard`, `guardrail`, `pipeline`, `githook`, `husky`, `pre-commit`,
     `pre-push`, `commit-msg`). Repository-root `hooks/`, `.git/hooks/`, `.husky/`, `.claude/`,
     `plugins/**/hooks/`, `guardrails/`, and `policies/` remain strictly `guardrails: true`.

## Consequences

- POs choosing `mini` retain full control over when to pay for an independent Critic cycle, with
  zero extra signatures in `signature` mode and zero prompt-injection bypass surface.
- Audit records and push diagnostics honestly distinguish `waived-by-po-mini` (with exact bound
  surfaces and paths) from `skipped-mini-low-risk`.
- Frontend applications using `src/hooks/` no longer trigger false `guardrails` escalations.
- `feature` and `epic` profiles remain strictly unaffected and continue to enforce mandatory Critic
  review.

## Rejected alternatives

- **Chat-only `--skip-mini-critic` without signing-card binding:** breaks the `signature`-mode
  trust boundary because an agent could supply the flag without the PO seeing or signing the waiver
  in their own terminal.
- **Unconditionally disabling Critic in `mini`:** removes all visibility and conscious human
  sign-off when a `mini` change unexpectedly modifies security, architecture, or guardrail surfaces.
