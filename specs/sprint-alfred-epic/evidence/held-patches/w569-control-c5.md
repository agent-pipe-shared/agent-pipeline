# Control slice C5 (trust-anchor slice 5) — result

- Checked commits: scratch clone commits a570f79dc (push-route repair), fbf95be00 (move) and f36990fdd (optimisation) over de85994d5, the content of `w569-trust-anchor-slice5-write-and-push.patch`.
- Checker: read-only fresh-context subagent (implement-tier model), questions of design section 5 "Control slice C5" plus registration, observers row, added refusal, optimisation, size and push-guard questions.
- Verdict: **C5 GREEN**.

| Q | Verdict | Evidence (paths under plugins/pipeline-core/) |
|---|---|---|
| 1 mintWrite guards equal the old prepareStateAuthorityWrite | yes | lib/pipeline-state-authority-core.mjs, same guards in the same order; boundary suite pins the guard text |
| 2 write calls only the registered writeState; push run only the registered runStateSource | yes | owner core; the core imports nothing from scripts/ or hooks/ |
| 3 parsers are not registered; pure helpers once, in lib/pipeline-state-core.mjs | yes | canonicalJson, isBlank, parseExactFlags declared once and imported back |
| 4 push-route repair has its own commit and case | yes | a570f79dc: `gitCandidate` → `defaultGitCandidate` plus the case in scripts/pipeline-state-push-anchor.test.mjs; the RED run is in evidence/C33-TA-S5-red-evidence.txt |
| 5 port is the closed nine, pinned | yes | frozen port, nine methods; the core's 25 exports match the pinned list |
| 6 a lib-facing export returns a frame, record or map | no | fresh frozen summaries, frozen terminals, opaque handles, the keyed port |
| 7 open checks shape, key, set-once; no key, port or callback leak | yes | three callbacks from one closed name list; executors return plain result data as before |
| 8 observers repoint; row question; offender list | yes | lib/session-authority-observers.mjs imports the owner core; its line-21 row names no path; registry row 37 still names the facade (slice 6 by design); LIB_INVERSION_OFFENDERS = onboarding-continuity, session-authority-registry |
| 9 added PS-AUTHORITY-OWNER-UNREGISTERED in the push run reachable on production | no | reachable only by a test or a post-slice-6 process without the facade |
| 10 optimisation commit behaviour-preserving | yes | one extracted loop, one closed callback-name list, the same conflict check |
| 11 sizes | yes | owner core 827 lines; facade 14,421 |
| 12 push block keeps every guard and code; waiver imported from its lib home | yes | challenge, confirmation and waiver guards verbatim; `criticalProofWaiverFor` imported, not copied |

Observation: the repair test and the repair share one commit, so the red-first order is proven by the RED evidence file, not by history.

Pre-existing red named by the slice: harness/scripts/check-verify-case-completion.test.mjs VCR01 (pinned case counts), identical at the base.

Not proven: no Critic has read slice 5; Full Verify and PO acceptance pending.
