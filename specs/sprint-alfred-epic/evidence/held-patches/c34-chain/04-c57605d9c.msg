feat(signing): attach plain-language signature purpose disclosures across all signing emitters (C34-SIG)

- Add localized (en/de) signatureHandoverPurpose entries in
  lib/critical-action-approval-card.mjs for all 21 signature kinds stating what
  is approved, what the signature binds, what happens after signing, and what
  happens without signing.
- Emit signaturePurpose / Purpose alongside signing commands in
  finish-feature.mjs, session-critic-finalizer.mjs, pipeline-state.mjs,
  push-prepare.mjs, push-init.mjs, guard-human-override.mjs,
  architecture-adoption.mjs, model-family-approval-request.mjs,
  release-preflight-cli.mjs, onboarding-continuity.mjs, and
  po-human-approval-core.mjs.
- Document the mandatory purpose relay in agent-obligations.md and
  skills/pipeline-start/SKILL.md, and add an enumerating test across all
  signing emitters.

AI-Assisted: true
Dispatch: stage-0 (elephant)
