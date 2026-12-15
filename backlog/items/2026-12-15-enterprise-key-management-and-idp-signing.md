---
schema: pipeline.backlog-item.v1
id: pipeline.enterprise-key-management-and-idp-signing
type: workflow-improvement
owner: pipeline
status: open
created: 2026-12-15
source: "Post-0.7 product-fit and market comparison against Candidate 111 multi-runner greenfield analyses (PO instruction, 2026-12-15: capture as post-0.7 backlog items, nothing for 0.7.0)"
sprint: none
done_when: manual
---

# Add pluggable enterprise signing backends (hardware tokens, OIDC/Sigstore) and centralized trust-anchor lifecycle

## Description

Currently, cryptographic human approvals rely on local OpenSSL Ed25519 private keys (`po-private.pem`) managed per workstation and confirmed per repository via TOFU into `project/critical-human-proof.json`. That model works well for solo developers and small teams, but regulated mid-market and enterprise organizations require centralized identity integration (SSO/IdP), non-exportable hardware keys, and centrally managed key rotation and revocation across repositories.

## Triggering situation

Post-0.7 market and product-fit review on 2026-12-15 noting that enterprise procurement requires SSO/central key management and revocation rather than unmanaged workstation PEM files.

## Affected artifact

- `plugins/pipeline-core/scripts/po-human-approval.mjs`
- `plugins/pipeline-core/lib/po-human-approval-core.mjs`
- `plugins/pipeline-core/lib/po-approval-proof.mjs`
- `plugins/pipeline-core/lib/critical-human-proof-policy.mjs`
- `docs/push-release-flow.md` and `docs/organization-policy-packs.md`

## Proposal

1. Introduce a pluggable signer backend interface alongside local OpenSSL PEM files, supporting SSH-agent / FIDO2 / PKCS#11 hardware tokens (e.g., YubiKey) and short-lived OIDC/Sigstore (Fulcio) certificates bound to a corporate Identity Provider.
2. Allow organization policy packs to distribute pinned `trustAnchors[]` and key-revocation lists centrally across consumer repositories, with fail-closed verification when a signer key is expired or revoked.
3. Preserve local OpenSSL Ed25519 signing as the zero-infrastructure default for personal and small-team use.

## Triage

- **Decision:** deferred — post-0.7.0 (Track B / v0.9 enterprise target; PO instruction, 2026-12-15).
- **Rationale:** Enterprise key lifecycle and SSO-backed signing belong in the post-0.7 regulated enterprise tier alongside multi-signer separation of duties.
- **Date:** 2026-12-15
