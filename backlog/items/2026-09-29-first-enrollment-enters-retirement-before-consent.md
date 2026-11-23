---
schema: pipeline.backlog-item.v1
id: pipeline.first-enrollment-enters-retirement-before-consent
type: defect
owner: pipeline
status: closed
created: 2026-09-29
sprint: alfred
done_when: manual
source: "Actual public fresh-root onboarding qualification after delivery of the signed retirement writer."
closed_at: 2026-11-23
closure_repository: self
closure_commit: 18c06f27b65f569a3780ebc258dd0cef5aea10ac
closure_evidence: plugins/pipeline-core/lib/pins/first-enrollment-enters-retirement-before-consent.test.mjs
---

# Keep first enrollment separate from retained enrollment retirement

Actual public portable plan/apply in an empty disposable root produced a ready
plan followed by `rollback-failed`. The caller started a retirement generation
before the first scaffold and attempted activation before fresh intake consent.
The writer correctly refused `ER-FRESH-CONSENT`; rollback then found a changed
Git control tree. The same route must work without supplying fixture consent
before the first public portable call.

Failure evidence: `scratch/0.7-final-source-patch-guard-qualification-20260929/manifest.json`,
SHA `03aea4efa4adbf81a850a967fcd8b7f89aa95bf2d5671d4174993dd9b4646d36`.
The correction observes selected-root history before mutation, skips retirement
for a genuinely fresh enrollment, and names explicit recovery/consent routes
for retained history. Writer consent/CAS/rollback protections remain required.

Correction evidence:
`scratch/0.7-fresh-onboarding-retirement-boundary-fix-20260929/successor-activation/manifest.json`,
SHA `1bf48f9999b5a00252752d028f116716a040df552fae95537535e9609d91ba3e`.
Four fresh-boundary regressions and a selected-root history regression have
directed receipts. The extended retained-history control follows real public
runtime initialization, decline/retire, explicit fresh consent, a named and
guard-admitted activation action, and actual active enrollment. It does not
claim full Source or installed acceptance.

## Direct activation route follow-up

The complete 23-case governance-scope suite after the non-Git reader repair
still has six original fresh-enrollment controls receiving `declined` where
the public explicit enrollment contract requires `active`. The current
`applyDecision` writes `declined` and begins retirement even when the selected
root has no transactional enrollment history. The earlier portable-caller fix
does not correct this separate caller. Frozen actual Source receipt:
`scratch/0.7-nongit-retirement-scope-reader-fix-20260929/manifest.json`, SHA
`b74c12812444d1f53dcfa0cc1ecb14d3412c0e022a2cbf95c901c3453b735933`.
Its result is 16 PASS and 7 FAIL, not an accepted Source candidate. The seventh
failure concerns authenticated onboarding of projection-only history and is
being checked against the retained-history contract separately.

An explicit enrollment of a genuinely fresh root must reach active scope
without granting plan approval. Existing transactional or corrupt history
must retain the retirement, fresh-consent, root identity, CAS and lock checks.
Preserve the original active assertions; accepting an unintended decline is
not a repair.

The direct-route correction is now delivered and qualifies all original 23
governance-scope callbacks, including the seven previously failing controls.
Frozen receipt:
`scratch/0.7-governance-scope-enrollment-contract-fix-20260929/manifest.json`,
SHA `9cf734a0255b82ecb2539d03732d5dadbabc6bd452d41f9ce9d324e4775771d2`.
The initial corrected 22/23 run is retained; an explicit retained non-Git
refusal-code correction completed the negative control. Genuine retained Git
history stays declined pending retirement and fresh consent. Current full
continuity receipt also passes 298/298 with this Source graph:
`scratch/0.7-current-source-continuity-after-governance-20260929/manifest.json`,
SHA `fe6671c73b8d7651c5d02b4043194fc5c35b6d53b6fd738ac10c5b58c0e711db`.
These receipts do not close full onboarding, Verify or installed acceptance.

## Acceptance

- First portable apply succeeds in empty and already initialized Git roots
  without a retirement generation or a manufactured consent checkpoint.
- Retained non-Git history refuses before mutation with explicit recovery.
- Retired enrollment remains declined without fresh consent, then has a
  reachable public activation route after valid fresh consent.
- Old approval remains invalid; foreign shared-worktree history is not adopted.
- Rollback preserves foreign concurrent Git bytes and removes only owned data.
- The complete committed suite includes OBC298 and FRB001–FRB004; qualify the
  installed candidate separately. Keep the item open until combined acceptance.

## Triage

- **2026-10-08 close-out check:** not closable — OBC298 label absent; installed-candidate qualification needs host run.

### Blocker analysis 2026-10-22

Read-only survey of the open clauses that the delivery remeasure assigned to native-host, verify-wsl, po-decision or po-signature (evidence: `specs/sprint-alfred-epic/evidence/blocker-analysis-2026-10-22/`). Status key: LINUX-RUN and WINDOWS-INTEROP-RUN are runs an agent can do from the WSL host; HOST-SESSION-NEEDED, PO-DECISION and PO-SIGNATURE are not agent work.

- **LINUX-RUN** — Run that case on Linux/WSL, where directory symlinks and mode bits exist
  The pin's HL physical-history case skips only when symlinkSync fails (typed host-limitation, PO decision K7), which does not happen on Linux. Run `node scratch/run-in.mjs <clone> <label> plugins/pipeline-core/lib/pins/first-enrollment-enters-retirement-before-consent.test.mjs`; closes on 0 skip, 0 fail. The item's other open parts (OBC298 label, installed-candidate qualification) are separate host work.

## Reconciled 2026-10-23

Text sweep K59-BACKLOG-TEXT-SWEEP-3. Superseded sentences above, kept as history:

- Blocker analysis 2026-10-22, LINUX-RUN bullet ("Run that case on Linux/WSL ... closes on 0 skip, 0 fail"), and the
  premise that the HL physical-history case is an empty skipped stub: commit `18c06f27b` replaced the stub with four
  cases (file and directory links at retained-history paths, refused by code `KICKOFF-PATH-UNSAFE` or
  `ER-HISTORY-UNSAFE`, link targets asserted untouched). The skip is now a typed conditional host-limitation skip taken
  only when the host cannot create a link. Measured again in a clean clone on Linux/WSL2 on 2026-10-23:
  `plugins/pipeline-core/lib/pins/first-enrollment-enters-retirement-before-consent.test.mjs` reports 9 tests, 9 pass,
  0 fail, 0 skip (the commit message records 8 pass, 1 skip before the change). The run is done; it is not work to do.
- Triage "2026-10-08 close-out check: not closable - OBC298 label absent": the pin case "AC6 the committed onboarding
  suite declares OBC298 and FRB001-FRB004, and OBC298 passes" passes in the same 9-case run.
- Still open and not agent work: qualification of the installed candidate on a host, and PO acceptance. The status stays
  `open`; the Triage block carries no Decision field and no recorded decision settles it, so it is left as it is.
