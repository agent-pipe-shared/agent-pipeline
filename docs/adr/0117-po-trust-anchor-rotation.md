# ADR-0117: Attended PO Trust-Anchor Rotation Command

- **Status:** Accepted
- **Date:** 2026-11-23
- **Deciders:** Product Owner, Pipeline Architecture

## Context

`project/critical-human-proof.json` pins the Product Owner's Ed25519 trust anchor(s). Previously, `po-human-approval.mjs setup` and `bootstrap-trust-recovery.mjs` could only register a first trust anchor when none was configured; an existing differing anchor produced `TRUST-ANCHOR-REPOSITORY-CONFLICT`. A PO who needed to retire an active key or recover from a lost key had no command to rotate the anchor, no cryptographic proof linking the old key to the new key, and no durable audit record of the rotation.

## Decision

1. **Attended human-only command (`po-human-approval.mjs rotate-trust-anchor`):** Add `rotate-trust-anchor` to `HUMAN_PO_SIGNING_COMMANDS` so guards forbid agent execution and only an attended human terminal can invoke it.
2. **Normal rotation (signed by current anchor):** Requires an active key in `--directory` matching a current anchor in `project/critical-human-proof.json`, plus a new Ed25519 key (`--new-directory` or `--new-public-key` + `--new-key-reference`) and `--reason`. The command builds a canonical `pipeline.trust-anchor-rotation-intent.v1` intent binding the repository root, previous anchors, new anchor, and reason, signs it with the current anchor key, verifies the detached Ed25519 proof against the current anchor set, and then atomically replaces `trustAnchors` with the new anchor (migrating legacy `v1`/`v2` policies to `v3`).
3. **Lost-key recovery path:** When the current key is lost, the PO passes `--lost-current-key --confirm-recovery` together with `--new-directory` (or `--new-public-key` + `--new-key-reference`) and `--reason`. The command requires explicit attended terminal confirmation before replacing `trustAnchors`.
4. **Immediate revocation and durable audit trail:** Replacing `trustAnchors` immediately invalidates proofs from the retired key (`ACCEPTANCE-PROOF-KEY-UNTRUSTED` / `PO-APPROVAL-TRUST-MISMATCH`). Every rotation appends a canonical `pipeline.trust-anchor-rotation-audit.v1` entry to `evidence/trust-anchor-rotations.ndjson` (keeping `project/critical-human-proof.json`'s closed v3 schema untouched) for the human to review and commit alongside `project/critical-human-proof.json`.
5. **Actionable refusals:** `ACCEPTANCE-PROOF-KEY-UNTRUSTED` and trust-anchor conflict diagnostics name `po-human-approval.mjs rotate-trust-anchor`.

## Consequences

- **Positive:** Planned key rotation is cryptographically chained to the retiring key; lost-key recovery is explicitly audited and gated by attended confirmation; retired keys lose signing authority immediately.
- **Negative / Trade-offs:** The PO still commits `project/critical-human-proof.json` and `evidence/trust-anchor-rotations.ndjson` in Git so the rotation enters the audited candidate history.

## Rejected Alternatives

- **Allow `setup` to overwrite existing anchors:** Rejected; silently replacing an established trust anchor breaks the security boundary that prevents unauthorized key substitution.
- **Embed rotation history inside `project/critical-human-proof.json`:** Rejected; `critical-human-proof.json` enforces a strict closed schema across all verifiers. Storing append-only audit records in `evidence/trust-anchor-rotations.ndjson` preserves schema compatibility.
