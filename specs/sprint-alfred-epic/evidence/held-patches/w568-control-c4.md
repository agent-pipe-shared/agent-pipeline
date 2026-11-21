# Control slice C4 (trust-anchor slice 4) — result

- Checked commits: scratch clone commits 9e05b9cb0 (move plus the two carried fixes) and dee4d319b (optimisation) over d6249c548, the content of `w568-trust-anchor-slice4-companion-write.patch`.
- Checker: read-only fresh-context subagent (implement-tier model), questions of design section 5 "Control slice C4" plus registration, carried-fix, optimisation, helper-exposure and size questions.
- Verdict: **C4 GREEN**.

| Q | Verdict | Evidence (paths under plugins/pipeline-core/) |
|---|---|---|
| 1 mintCompanion carries every old mint guard | yes | lib/pipeline-state-authority-core.mjs: source and validated guards verbatim, same order (guard, projection root, planner, duplicate check, preimages) |
| 2 planner passes only an effect list for pre/postimage | yes | the mint sets preimage and postimage after the planner's keys; extra effect keys survive |
| 3 seal refuses undeclared and repeated effects | yes | sealStateCompanion identical to the old code |
| 4 facade keeps a copy of map, brands or entry sets | no | facade reaches them only through the port and imported predicates |
| 5 port grew by exactly three methods, pinned | yes | seven methods, frozen plain object; boundary suite pins the list and counts call sites |
| 6 prompt impossible while a boundary is held | yes | guard text identical; a mutation case in the boundary suite |
| 7 open checks shape, key, set-once; no replacement, no leak | yes | INVALID, FOREIGN, CONFLICT in that order; callbacks frozen; key, port and claim unexported |
| 8 carried fix (a): refused claim prints the typed refusal with exit 2 before any write | yes | the first port read is inside the dispatcher's try; the writer-commit wrapper only reads (`git status`) before the refusal |
| 9 carried fix (b): AFK source list names the lock core | yes | lib/onboarding-continuity.mjs, both lists name slot, owner core and lock core |
| 10 optimisation commit behaviour-preserving | yes | the two mints share one helper behind their verbatim guards; the validated path's extra duplicate check cannot fire (its planner dedupes) |
| 11 moved stateless helpers expose owner state | no | each uses only its arguments, fs and the registry boundary |
| 12 owner core under 1,000 lines | yes | 324 lines |

Observation: after a refused claim the typed print names the code and reason of `PS-AUTHORITY-OWNER-UNREGISTERED` but not the remembered cause of the refused claim (slice 4 notes); informative only.

Stack suites after slice 3 (Coordinator, private TMPDIR): native-host state and finalizer suites, po-human-approval, close-path e2e, design-approval-route e2e, the two harness pipeline-state ledgers and the lock-wait suite, 435/435.

Not proven: no Critic has read slice 4; Full Verify and PO acceptance pending.
