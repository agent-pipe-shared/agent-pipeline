---
schema: pipeline.backlog-item.v1
id: pipeline.a-signature-command-is-handed-over-without-saying-what-it-approves
type: workflow-improvement
owner: pipeline
status: closed
created: 2026-11-21
source: "PO 2026-11-21, after the Antigravity greenfield review: with every signature command the runner must explain once, in plain terms, what the signature is for"
sprint: alfred
done_when: manual
closed_at: 2026-11-23
closure_repository: self
closure_commit: 8f606e3629d92c4ff8e0e1625b28a6efd13a244c
closure_evidence: plugins/pipeline-core/lib/critical-action-approval-card.test.mjs
---

# A signature command is handed over without saying what it approves

## Description

The Pipeline asks the PO for signatures at many points: design approval, product acceptance, push, SBOM override, the Critic PO exception (ADR-0110), a human guard override, a model-family approval, an architecture adoption, the onboarding key setup. Each stop prints a copy-safe command and a request file. What the PO is told about the purpose depends on the agent's wording that day. The closed item `2026-08-28-agents-talk-the-po-out-of-the-signature-instead-of-walking-it` explains to agents why signatures exist, but it puts no per-signature explanation in front of the PO.

## Requirement (PO 2026-11-21)

Every time a runner hands the PO a signature command, it first explains once, in plain terms and in the PO's language, what this signature is for:

- what is approved (the design, this candidate, this push to this destination, a skipped Critic part, and so on);
- what the signature binds (commit, tree, scope, expiry), in one plain sentence;
- what happens after the signature, and what happens if the PO does not sign.

## Direction

- Each signature kind carries one fixed purpose text, kept next to the kind (for example in `lib/critical-action-approval-card.mjs` or the request builder of each kind), and every stop that prints a signing command prints that text with it.
- The agent obligations (`templates/prompts/agent-obligations.md`) and the pipeline-start skill say that the purpose is relayed to the PO before the command, in the PO's language, never paraphrased into a different meaning.
- A test enumerates every emitter of a signing command (`sign-intent`, `authorize-by-signature`, the push and guard-override ceremonies) and fails when one has no purpose text.

## Done when

Every signing stop on all three runners prints its purpose with the command, and the enumerating test is green.
