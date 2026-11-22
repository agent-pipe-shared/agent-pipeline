fix(signing,gh-auth): attach proof-wait to close signature stops, name trust-policy.json and isolate gh auth host mutations (D35-1)

- Attach awaitSignatureFields (subjectSha256: null) via closeSignatureWait in scripts/finish-feature-support.mjs and scripts/finish-feature.mjs on ONESHOT-ACCEPTANCE-SIGNATURE-REQUIRED and SBOM override stops so proof-wait.mjs observes scratch proofs automatically without asking the PO to report back.
- Explicitly name <key-directory>/trust-policy.json (never authority.json) in both CRITICAL-PROOF-EXTERNAL-PATH branches of scripts/pipeline-state-c34-11.mjs, and inspect all pipeline-state(-c34-*) source modules in pipeline-state.test.mjs for the single ACTIVE_FEATURE_PHASES set.
- Add DELIVERY-GH-AUTH-HOST-MUTATION in lib/gh-cmd.mjs for gh auth mutations and route it to external-operator-required (HGO-EXTERNAL-GH-AUTH-REQUIRED, attended-host-terminal, user-copy-only) in lib/human-guard-override-c34-3-core.mjs, lib/human-guard-override-c34-5-core.mjs and lib/guard-handoff-offer.mjs instead of HGO-NARROWER-PUBLICATION-REQUIRED (D35-1).

AI-Assisted: true
Dispatch: stage-0 (elephant)
