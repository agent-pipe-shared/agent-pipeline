---
schema: pipeline.backlog-item.v1
id: pipeline.greenfield-approval-policy-applies-after-intake-transition
type: defect
owner: pipeline
status: closed
created: 2026-09-27
source: "Codex/WSL greenfield review B4 and Claude/Windows greenfield review F-03, 2026-09-27; Codex historical ordering remains unverified, Claude reports guard refusals in three lifecycle phases."
sprint: alfred
done_when: manual
closed_at: 2026-11-23
closure_repository: self
closure_commit: 76d9fbbd69eb3e81099368d6574114e4330ca31e
closure_evidence: plugins/pipeline-core/lib/pins/greenfield-approval-policy-applies-after-intake-transition.test.mjs
---

# Greenfield approval preference can be applied only after an intake phase transition

## Description

The Codex greenfield review reports that the PO had already selected signed
plan and push approval, while `pipeline.user.yaml` still declared `chat`.
The returned policy action was refused by the intake lifecycle guard, then a
later driver call applied the same preference but returned `no-progress` with
exit 1 despite a ready/signature readback. The current consumer tree has the
signature values, so the historical ordering and return-code mismatch need
a controlled reproduction before calling the product defect fully proved.
The independent Claude/Windows run also reported that `onboarding-init.mjs`
published a `pendingAsks[].applyAction` for approval mode and trust-anchor
setup, but the guard refused that action in three phases. The driver advertises
an answer channel that the phase admission does not reliably allow.

## Triggering situation

The 2026-09-27 Codex/WSL fresh Feature onboarding. The source review is
`specs/sprint-alfred-epic/evidence/0.7-codex-greenfield-advisor-triage-2026-09-27.md`.

## Affected artifact

`onboarding-init.mjs`, the intake checkpoint and gate-preference application,
`project-onboarding-v3.mjs`, and the lifecycle admission for returned actions.

## Proposal

Replay the exact fresh-intake sequence with a PO answer selecting signature
approval. Apply the preference atomically before the state moves beyond the
permitted intake phase, or return a typed repair action admitted in that phase.
Make the driver result agree with its readback: a successful policy mutation
cannot be reported as `no-progress`.

## Acceptance

- A fresh Codex/WSL project records the answered approval modes before any
  plan signing or export decision; no second ask is required.
- The returned action is executable in the phase that returns it.
- A replay covers the previously refused action and the ready-but-exit-1 case;
  a successful repair exits successfully with a matching readback.
- The prior report's exact historical sequence is verified or explicitly
  corrected before a product fix is claimed.
- Every published `pendingAsks[].applyAction` is admitted in the phase that
  publishes it, including trust-anchor and approval-mode changes, or the ask
  is withheld with a typed executable recovery action.

The Claude report is at `scratch/pipeline-greenfield-review-2026-09-27.md`
in the external consumer project.

## Triage

## Confirmed producer/guard mismatch and preparation (2026-09-28)

`initialGitAuthorAction` always publishes the confirmed or placeholder
`--language` argument with shared approval answers. The driver accepts only
de/en; canonical `sanctionedDriverArgs` omits this argument from its initial
answer shape, so even a correctly answered published action cannot match.
This proves an argv mismatch; it does not independently prove the reported
historical phase sequence or ready-but-exit-1 outcome.

`scratch/onboarding-driver-language.patch` adds bounded de/en parity to that
shape and prepares guard fixtures for intake/bootstrap phases, omitted or
complete identity, invalid language, duplicate fields and incomplete identity.
Three exact proposed-qualifier tests pass, including existing/new external
trust-anchor shapes and negative root/enum/policy checks. They do not replace
full guard/producer replay or the pending driver exit-code reproduction.
The item remains open; source integration and live Codex readback are pending.

## Actual published first-answer route (2026-09-28)

Two controlled de/en cases now use the real publisher's first
`pendingAsks[].applyAction`, fill its synthetic PO answers, pass the exact argv
through the proposed qualifier/actual guard and then execute the public CLI.
Both exit 0 with `INITIAL-ANSWERS-APPLIED`, record signature preferences and
selected language, retain the held author and do not repeat those questions.
The intake checkpoint stays absent: answering preferences does not manufacture
intake consent. Separate trust setup remains pending and is never executed.

`scratch/onboarding-answer-route-evidence.md` binds aggregate
`5de8ddca97b83d11c218f4e8d50274e20399c05740e4f0a1bad23e6d283e2029`,
commands, results and declared substitutions. Child product module bytes are
unchanged; an explicit OS-home provider hook and controlled Codex stub isolate
the fixture. This is actual publisher/driver execution, not a fully canonical
graph or native installed-host qualification. No signature/key ceremony ran.

The source no-progress mechanism is understood, but no current product replay
confirms the historical successful-signature-readback/exit-1 sequence. The denied
stdin microreplay was never executed or rerouted. This preparation establishes
the concrete language-bearing action's admission; historical ordering remains
unconfirmed and the item stays open. A separately confirmed home dependency
seam is recorded in `2026-09-28-onboarding-home-override-does-not-bind-machine-plane.md`.

### Blocker analysis 2026-10-22

Read-only survey of the open clauses that the delivery remeasure assigned to native-host, verify-wsl, po-decision or po-signature (evidence: `specs/sprint-alfred-epic/evidence/blocker-analysis-2026-10-22/`). Status key: LINUX-RUN and WINDOWS-INTEROP-RUN are runs an agent can do from the WSL host; HOST-SESSION-NEEDED, PO-DECISION and PO-SIGNATURE are not agent work.

- **HOST-SESSION-NEEDED** — Live Codex/WSL readback of a fresh greenfield project (item says live Codex readback is pending)
  Needs the installed Codex host on WSL driving a fresh onboarding with a real authenticated model turn and the PO's approval answer; agents may not make a model call. Observed: pendingAsks applyAction admitted in the publishing phase, answered signature modes recorded, driver exit 0 with matching readback. The stubbed P6 replay in the pin already passes.
