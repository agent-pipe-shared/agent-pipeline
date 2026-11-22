feat(runner-switch,critic): add PO-approved mid-flight runner handover and split-packet rebind (ADR-0115, C34-RSW)

- Add runner-switch inspect/prepare-rebind/apply-rebind to classify carried state and rebind open Critic packets across runners only with PO approval.
- Preserve settled split Critic child Source returns across runner handover so only missing entries run on the target runner.

AI-Assisted: true
Dispatch: stage-0 (elephant)
