# 0115 — Mid-flight runner handover and PO-rebound Critic packets

- **Status:** accepted
- **Date:** 2026-11-21
- **Context:** Operators routinely work across Claude Code, Codex, and Google Antigravity on the same governed repository — most often when a provider hits rate or session limits during a large split Critic round or mid-feature implementation. Previously, git-committed artifacts (`project/pipeline-state.json`, `pipeline.user.yaml`, approved PRDs/Specs, consumed Critic receipts, registered review lineage, and Verify evidence) carried over naturally, whereas an **open claimed session Critic packet** (`.git/agent-pipeline/critic-packets/<packetId>/`) was cryptographically bound to the originating runner (`packet.route.runner`, `claim.body.adapter`, `sessionBinding.sessionId`, and each child's `source-return-<sha>.json` `claimant` + `packetDigest`). Switching from Claude Code to Antigravity mid-round forced discarding all already-settled module Critic returns and paying for a brand-new full split round, or resorting to manual edits inside `.git/agent-pipeline/`.

## Decision

1. **Sanctioned inspection and three-bucket classification (`runner-switch.mjs inspect`):** `plugins/pipeline-core/scripts/runner-switch.mjs inspect --root <repo> --to <claude|codex|antigravity>` inspects repository state and `.git/agent-pipeline/critic-packets/` read-only and classifies every artifact into:
   - `carries-over`: committed feature/plan state, routing authority, consumed Critic receipts, and Verify runs;
   - `rebindWithPoApproval`: open claimed session Critic packets bound to another runner, listing settled vs missing split entries;
   - `restartOnTargetRunner`: runner-local session bootstrap and any uncommitted in-flight subagent dispatches.
2. **PO-gated open Critic packet rebind (`prepare-rebind` + `apply-rebind`):**
   - `prepare-rebind` writes a closed, digest-bound request (`pipeline.runner-switch-rebind-request.v1`) in `scratch/runner-switch-rebind-request-<intent16>.json` binding `featureId`, `packetId`, `priorPacketDigest`, `candidate` (`commit`, `tree`), `fromRunner`, `toRoute`, `targetSessionId`, `settledEntries` (`entryId` + `verdictSha256`), `reason`, and `expiresAt`, and prints the copy-safe `po-human-approval.mjs sign-intent --request` block together with the localized `signaturePurpose` (`runner-switch-packet-rebind`).
   - `apply-rebind` verifies the PO's detached Ed25519 proof against `project/critical-human-proof.json` in signature mode (or records explicit `chat-attributed-unattested` approval in chat mode), refuses if the packet drifted from `priorPacketDigest` or left `claimed` phase, writes an audit record to `.git/agent-pipeline/critical-approvals/approvals/runner-switch-packet-rebind/`, and atomically re-seals `packet.json` (stripping any source-runner-specific `modelRole`), `claim.json`, `state.json`, generic/feature batch reservations, `session-admission.json`, and existing settled `source-return-*.json` bindings (`packetDigest`, `claimant`, `sessionId`, `expiresAtMs`) while keeping every child `verdict` and `verdictSha256` byte-identical.
3. **Only missing entries run on the target runner:** After `apply-rebind`, the target runner dispatches fresh Critics only for the remaining missing split entries, merges via `critic-split-merge.mjs --packet <packetId>`, and finalizes via `session-critic-finalizer.mjs finalize` with `independence: "source-issued-origin"`.

## Consequences

- Operators can switch between Claude Code, Codex, and Antigravity mid-round without losing settled module Critic verdicts or tampering with `.git/agent-pipeline/`.
- No agent can self-rebind a Critic packet across runners without PO authorization (`RSW-PROOF-REQUIRED` in signature mode), and any packet mutation between `prepare-rebind` and `apply-rebind` fails closed (`RSW-PACKET-DRIFT`).

## Discarded alternatives

- **Automatic silent rebind on bootstrap without PO approval:** Rejected; changing the runner and session bound to an open Critic packet alters the provenance envelope of an active gate and requires an explicit PO decision.
- **Releasing the open packet and starting a new round:** Rejected for mid-split switches; wastes all settled child Critic runs and hits `SCF-RANGE-ALREADY-ADMITTED` on full-round ranges.

## Resubmission

Revisit if native cross-runner subagent attestation introduces runner-signed child receipts that carry their original runner identity independently of the packet claim.
