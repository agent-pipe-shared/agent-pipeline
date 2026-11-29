# Triage: Claude Code on Windows greenfield report `TabletApp_claude_070_12` (2026-11-29)

Source: the PO's greenfield analysis of a Claude Code run on Windows (main session Opus 5.5, Goldfish Sonnet, Critic Opus; profile `feature`, `signature` mode), built with the plugin of the other PC, which had not received candidates 69 and 70. The run did not finish in about ten hours: 589 min active (native comparison 27 min, factor about 21), 13 PO messages plus 2 signatures, 933 main and 1,424 subagent tool calls, 8 compactions; the feature was closed but the push was blocked. The report itself is the PO's private file; this page keeps only the findings and their triage against the current tree. Product content (the family app) is out of scope by standing PO decision; only Pipeline behaviour is triaged.

Verdicts as in the [Antigravity triage](../c69/agy-greenfield-070-12-triage-2026-11-28.md): **fixed in C69/C70** (a commit of those chains removes the cause; to be confirmed by the next greenfield run), **confirmed** (the cause is read in the current code), **not confirmed yet**, **agent**.

## Where the time went (report section 2)

| Phase | Active | Share | Main driver |
|---|---|---|---|
| Onboarding | 27 min | 5 % | fixed cost |
| Design to approval | 60 min | 10 % | three readiness rounds, the third only for an ADR binding |
| Implementation | 109 min | 19 % | ten Goldfish, 13 of 26 returns refused on the host commit path check |
| Verify, security, Critic | 343 min | 58 % | ten Critic children, 21 correction Goldfish, 5 browser-verify runs, E2E Goldfish dispatched three times |
| Acceptance and close | 43 min | 7 % | `finish-feature --one-shot` ten calls, two hook bypasses |
| Push preparation | 7 min | 1 % | aborted, one question open overnight |

Token pots (report estimate): product work 33 % of output, required review work 50 %, pure administration 17 % of output but 61 % of cache reads (685 orchestrator turns re-reading the context, 8 compactions).

## Ranked findings

Code check on HEAD `1ab5d42b3` (C70 stamped), read only. Paths relative to `plugins/pipeline-core/`.

| # | Report prio | Finding | Triage | Evidence read | Proposed route |
|---|---|---|---|---|---|
| W1 | P1 | A scratch script FILE (`node scratch/analysis/t10-write.mjs`) appended to a product file with no active feature; the same write through `node -e` is refused | **confirmed**, a deliberate admission | `lib/guard/devplan-shell-lane.mjs:119-125`: exactly `node scratch/<name>.mjs` is the draft-phase scratch-script shape (AC-207, PO decision 2026-10-16 #10 B) and its text is never read; `lib/guard/control-plane-script-scan.mjs` scans script text only for control-plane spellings. A commit of such a write still meets the commit-time stage-0 check | **PO decision** (tile W1): a static product-write scan of the admitted scratch script, the same shape as the control-plane scan |
| W2 | P1 | The close commit refused with `GIT-03-STAGE0-EXCEEDS-BOUND` (audit bundle counted); the PO committed twice with `--no-verify` | **fixed in C69** | `c86980bab`: `lib/stage0-commit-footprint.mjs:72` exempts `architecture/` and `audit-bundles/`; C70 C/D add the other close commit forms and the `.gitleaksignore` append (`5035034ee`) | confirm on the next run |
| W3 | P1 | Security verdict PASS with 4 of 5 semgrep medium findings untriaged | **confirmed**, by design | `lib/security-completeness-gate.mjs:339-347`, `lib/security-triage-receipt.mjs:33-59`: receipts are required only for the DOM-injection-sink class; `scripts/finish-feature.mjs:901-902` names the rest after the close | **PO decision** (tile W3, with W4) |
| W4 | P1 | A triage commit after the close broke the Critic carry and blocked the push | **confirmed** | `lib/accepted-candidate-follow-up.mjs:17-34` does not list `project/security-triage-receipts.json`; triage is only raised after the close (`finish-feature.mjs:901-902`) | with W3: the triage happens before the freeze, so the receipts are part of the accepted candidate |
| W5 | P1 | Security evidence not in the audit bundle; SBOM `gap/UNREADABLE` | **confirmed** for the security record; SBOM cause **not confirmed yet** | `finish-feature.mjs:725` builds the bundle request without the security scan; `lib/audit-bundle.mjs:80`, `:414-420`, `:442-444` | build: the close carries the security record into the bundle; SBOM needs the run's record file |
| W6 | P2 | 13 of 26 Goldfish returns refused with `AGY-HOST-COMMIT-PATH-MISMATCH`; RED evidence committed afterwards as stage-0 commits | **confirmed** (probable cause) | `lib/agy-host-commit-admission.mjs:53-58` derives `evidence/<id>-red-evidence.txt` and a `specs/<feature>/evidence/...` path only when the criterion source lies there; any other RED path refuses the whole return (`:255-258`) | build: the RED evidence path the briefing names is part of the package write scope and is committed with the Goldfish commit |
| W7 | P2 | `finish-feature --one-shot` ten calls; leftovers `critic/` and `gate-changes.json` | **confirmed** for the names | `finish-feature.mjs:544-550`, `:641`, `:722-723`; `lib/pipeline-owned-files.mjs` names neither | build: the close's own leftover list includes both; the ten calls need the run log |
| W8 | (refusals) | `GUARD-DEVPLAN-SHELL` refused `module-slice-proposal.mjs` and `design-review-receipt.mjs` in design | **not confirmed yet** | both are in `lib/guard/command-catalogue.mjs:131,152`; admission in draft depends on `sanctioned-args-scripts.mjs` | build: a guard fixture per script in draft, admitted |
| W9 | P2 | No vertical slice; modules cut horizontally; first whole-app browser check only at Verify | **confirmed**, by design | `scripts/dispatch-briefing.mjs:94-127` `verticalSliceFirstWarning` is a warning only (PO decision 2026-11-10) | **PO decision** (tile W9) |
| W10 | P2 | The agent stopped three times without a gate | **confirmed** | `hooks/hooks.json:202-216`; `hooks/stop-suggest.mjs:419-484` blocks only for an unwaited live Goldfish; the phase suggestion never blocks (`:61`) | **PO decision** (tile W10) |
| W11 | P3 | The ledger counts an open `AskUserQuestion` as run time (485 min overnight) | **confirmed** | `lib/usage-ledger-core.mjs:549-579` counts human wait only between turns and for signature waits | build |
| W12 | P3 | The boundary check passes while modules couple through a browser global | **confirmed** (disclosed in the coverage text) | `scripts/architecture-boundary-check.mjs:56` | build: a module file that writes a shared global makes the result `unverified`, not `pass` |
| W13 | P3 | Reads of the runner's own transcript folder refused | **confirmed**, by design | `lib/guard/read-scope.mjs:19-68` admits only the current `transcript_path` | none now; the forensics reference names the dedicated reader |
| W14 | P3 | `node -e` reading the state file refused as `GUARD-READ-COMMAND-UNSUPPORTED` | **not confirmed yet** | not traced | small: name the opaque-interpreter cause in that refusal |
| W15 | (docs) | ADR drafts stay beside the accepted ADRs; one decision has only a draft and a register entry | **confirmed** | `scripts/create-adr.mjs:14,20-21`; `lib/architecture-prospective-materialization.mjs:76-79` | build: the close lists drafts without an accepted record as an open check |
| W16 | (audit) | The `--no-verify` commits are not recorded in the audit bundle | **confirmed** (negative search) | `lib/audit-bundle.mjs`, `lib/close-commit-split.mjs` | build: the bundle names every commit of the feature range that lacks the hook's own trailer evidence |
| W17 | (loops) | Design review round 3 only for an ADR binding | **not confirmed yet** | not read | read: bind the ADRs before the first readiness round |
| W18 | P3 | The Critic missed one spec duty (`persist()` at every start) | **agent** for the miss; a traceability check is a real gap | not read | later: a spec-duty-to-test map before the Critic |

## Toil scan (PO request 2026-11-29)

Toil the ranked findings do not name, from the phase, loop, gate and cost tables. Status: not confirmed in code unless a reference is given.

| # | Toil | Seen in | Cost | Direction |
|---|---|---|---|---|
| W-T1 | Verify / Critic / correction is 58 % of the active time; layout and integration defects surface only there because no end-to-end slice ran first | phase table, S5, fix `bcacc4f` | 343 min | vertical slice with a browser check before the breadth wave (see ranked finding on the slice gate) |
| W-T2 | Every Critic defect becomes its own correction dispatch (21 for 17 defects), each landed and evidenced one by one | S4, S6 | most of the 444 main-agent tool calls of phase 5 | one correction dispatch per module and round, landed with the wave landing command of C70 |
| W-T3 | The same Goldfish is re-dispatched three times within eight minutes after dispatch-time refusals (`NGHS-ITEM-*`) | S6 | three dispatches | a pre-dispatch check that runs the item checks the host will run, before the Agent call |
| W-T4 | Eight compactions in twelve hours, each rebuilding the cache | report 2.2 | a large part of the 129 M main cache reads | compact outputs by default (C70 toil T6), fewer orchestrator turns per return |
| W-T5 | The PO pasted the `sign-intent` output into the chat at acceptance although a proof wait exists | gate table, T 21:54Z | one PO step, one copy | same as Codex X11; C70 Z adds the proof-wait guard for the merged ceremony; confirm on the next run |
| W-T6 | The browser route was decided at hour six (Playwright install question 17:28) and two verify runs were `UNAVAILABLE` first | S5, gate table | two verify runs, one PO question late | C70 T reads the browser capability at bootstrap; add the install offer to that same moment |
| W-T7 | The E2E suite is not reproducible after the run: the Playwright version is pinned and not installed on the machine | report 7.1 | 12 skipped tests | the Verify record names the exact install command of the pinned runner, and the close lists it as an open check |
| W-T8 | A question asked late in the evening blocked the push preparation overnight | phase 7 | the run ended without a push | before a question, state which part is finished and what the answer unblocks; a question that only gates the push waits behind the acceptance, not in front of it |
| W-T9 | The audit index for humans was written by hand (about 15 min); 52 evidence JSON files are hard to read | report 6.2, 7.3 | 15 min per run, low reader value without it | the close writes a readable index into the audit bundle (what was checked, by whom, with which result, which key signed) |
| W-T10 | Argument errors on Pipeline scripts (`CLOSE-ARGS`, `CPO-ARGS`, `CDP-ARGUMENT`, `PREP-ARGUMENT`, `MSP-USAGE`) | refusal table | about 37 refusals of agent or grammar kind in total | C70 S2 synopses address part; every argument check reports all missing flags at once (C70 toil T11) |
| W-T11 | PowerShell grammar refusals on Windows (`GUARD-POWERSHELL-GRAMMAR` 3) without a working spelling | refusal table | one turn each | each refusal carries a working form in `retryActions`; the observed commands become fixtures |
| W-T12 | A stale `remote-tracked` declaration stays in the history after the run removed the remote | report appendix | reader confusion | the push readers name the declared and the observed remote when they differ |

## Improvements for the user (PO request 2026-11-29)

| # | What the PO felt | Direction |
|---|---|---|
| W-U1 | Three nudges ("weiter", "okay", "was fehlt denn hier noch?") because the agent stopped without a gate | a Stop hook that refuses the end of a turn while the queue has a dispatchable next action and no gate is open (see ranked finding) |
| W-U2 | Two `git commit --no-verify` by hand to get past a Pipeline gap | cause fixed in C69 (audit bundle exemption); the refusal text names the governed override route first, never a bypass |
| W-U3 | Two signature ceremonies with a terminal switch and copying, plus the push still to come | C70 Z: one closing signature for acceptance and push; the design signature stays |
| W-U4 | The family gets a developer README, the native run gave a better plain-language guide | when the PRD names non-technical users, the spec carries an acceptance criterion for a user guide in their language, checked at close |
| W-U5 | A late tool decision (browser install) instead of one onboarding question | ask once at onboarding with the capability readback (W-T6) |
| W-U6 | No progress signal during long phases | one status line per return (feature, phase, next step) is already the skill rule; the next report should count whether it held |

## PO decisions (tiles, 2026-11-29)

| Tile | Decision | Consequence |
|---|---|---|
| W1 scratch script writes | **Scan the text.** Before an admitted `node scratch/<name>.mjs` runs, the guard reads the script, as the control-plane scan already does; a script that holds a write API (`writeFile*`, `appendFile*`, `rm*`, `rename*`, `copyFile*`, `mkdir*`, streams, `child_process` writers) together with a path outside `scratch/` is refused, and the refusal names the feature route. Read-only and scratch-only scripts stay admitted. | narrows AC-207 (PO decision 2026-10-16 #10 B): ADR addendum and register entry before code; deep tier (guard code) |
| W3/W4 security triage | **Triage before acceptance.** Every finding from medium upward needs a triage receipt before the acceptance freeze; until then the verdict is not PASS but names the number of open findings; the acceptance signature shows the receipts, so they belong to the accepted candidate and the Critic carry and the push stay intact. | changes the receipt rule of `lib/security-triage-receipt.mjs` (today only the DOM-injection-sink class): ADR addendum and register entry; deep tier (security) |
| W9 vertical slice | **Gate for `feature` and `epic`.** The first implementation wave is one end-to-end slice (start screen, one domain module, one browser check); only then does the Pipeline release the breadth wave. `mini` stays free. | supersedes the warning-only PO decision of 2026-11-10: ADR and register entry; deep tier (lifecycle gate) |
| W10 stop without gate | **Keep as is.** The Stop hook continues to block only for an unwaited live Goldfish. | no change; the next greenfield report counts stops without a gate again |
