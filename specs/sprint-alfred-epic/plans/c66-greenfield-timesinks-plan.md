# Candidate 66 — greenfield time sinks: root causes and build plan

Status: analysis and plan only. Nothing here is built, verified or accepted.
Briefing: C66-GF-TIMESINKS-PLAN (criterion AC-175). Source read at candidate `5db850d96`.

## How to read this plan

- Inputs are the three forensic reports and the synthesis next to this file
  (`report-claude-windows.md`, `report-codex-wsl.md`, `report-agy-wsl.md`, `interim-synthesis.md`).
  They are referenced by section and not restated. Their timestamps and refusal codes are taken as
  given; every causal claim was checked against the Pipeline source.
- Each sink section states the status of the forensic hypothesis as **confirmed**, **partly
  confirmed**, **refuted** or **not established**. "Not established" means the source read for
  this plan does not settle it; the first step of the owning work package names how to settle it.
- Evidence is `path:line` at the candidate above. Line numbers move; the check file beside this
  plan verifies that every cited line exists in the checkout it runs in.
- Savings are taken from the measured runs. They are per run of the measured size, not a promise.
- No product test was run for this plan. Source reading only.

Summary of what the source shows:

| Sink | Hypothesis status | Fixable in the Pipeline | Measured cost (report) |
|---|---|---|---|
| S1 | confirmed (no enforced bound on either side) | yes | 21,646 s stall (agy) |
| S2 | Codex binding mechanism confirmed in source; partly for the serial chain | mostly | Codex about 17 min + 14 min; Claude 509 s per four-way build |
| S3 | confirmed | yes on Codex; Antigravity not established | 1,380 s (Codex) |
| S4 | confirmed for the merge loop; partly for the wrong reference | yes | 2,037 s (Claude), about 460 s (agy) |
| S5 | partly confirmed (mechanism found, the extra paths not established) | yes | about 1,019 s + 128 s (Claude) |
| S6 | partly confirmed | partly | about 2,535 s, of which 1,453 s is a product fix |
| S7 | confirmed (two runs by construction, a third on a note) | yes | 479 s (Claude) |
| S8 | confirmed | yes | about 560 s (agy) |
| S9 | confirmed, all three defects | yes | no run time; wrong totals |
| S10 | not established (optional) | measurement first | about 1,357 s (Claude) |

## S1 — Hung subagent or background test with no watchdog

Forensic source: agy report sections 0, 1 (phase 8) and 3 (sink 1); synthesis item 1.

**Forensic claim status:** confirmed. Nothing in the Pipeline bounds a check run inside a Goldfish,
and nothing bounds the coordinator's wait for a silent child on Antigravity.

**Root cause:** three gaps that line up.

1. The Goldfish's check run has no time bound that a process enforces. The test-first step tells
   the Goldfish to run the criterion cases RED and names no limit
   (`plugins/pipeline-core/lib/dispatch-briefing-build.mjs:592-593`). The rules against
   backgrounding are text only (`plugins/pipeline-core/lib/dispatch-briefing-build.mjs:627`,
   `templates/prompts/goldfish-task.md:413-415`). The evidence writer the briefing points at has a
   `--timeout` flag, but it is optional and has no default
   (`plugins/pipeline-core/scripts/capture-evidence.mjs:82`,
   `plugins/pipeline-core/scripts/capture-evidence.mjs:92-109`), so an unbounded run is the
   default. On Antigravity the host itself moved the long command to a background task, so the
   text rule could not hold: the child waited for a completion that a hung process never sends.
2. The coordinator has no enforced wait. For Codex the launch answer carries a wait contract and a
   guard enforces it (`plugins/pipeline-core/scripts/codex-native-dispatch-prepare.mjs:126-128`,
   `plugins/pipeline-core/hooks/codex-pretool-guard.mjs:463`). For Claude the happy path names a
   bounded wait command (`plugins/pipeline-core/skills/pipeline-start/references/happy-path.md:102-105`).
   For Antigravity the happy path names the launch only
   (`plugins/pipeline-core/skills/pipeline-start/references/happy-path.md:98-100`), and the one
   watchdog instruction is an advisory `watchdogHint` string inside the `next` object of one verb
   (`plugins/pipeline-core/scripts/prepare-dispatch.mjs:142`). It was added on 2026-11-23 (commit
   `de3adc5f5`); whether the measured build carried it, and whether the correction dispatch went
   through that verb at all, is not established. Either way a hint is not a bound.
3. A staleness threshold exists but nothing evaluates it unasked. The fan-out ledger defines a
   silent slice as stale after 20 minutes and says that such a slice never frees its slot by itself
   (`plugins/pipeline-core/lib/fanout-ledger.mjs:18`, `plugins/pipeline-core/lib/fanout-ledger.mjs:52`).
   It is read only when someone runs the queue status.

**Evidence:** the citations above. The rule that a turn must not end to wait applies only "while
ready slices remain" (`plugins/pipeline-core/skills/pipeline-start/references/happy-path.md:105`),
so ending the turn while the last slice of a wave runs is within the text.

**Change:**

- A. Bound every check run in the process the Pipeline owns. `capture-evidence.mjs` gets a default
  timeout (proposed 600 s; a package may set `checkTimeoutSeconds` up to the existing 3600 s cap).
  On timeout it ends the whole process tree, writes the evidence file with the partial output and
  exits with a typed line `CAPTURE-TIMEOUT` naming the command and the bound. The generated
  briefing prints each targeted check and the RED step as the wrapped command with its bound, so
  the bounded form is the one the Goldfish copies (WP-2, WP-3).
- B. Give every runner the same bounded coordinator wait. `wait-host-commit.mjs` becomes the one
  runner-neutral wait: it takes the dispatch id, waits in the foreground for a bounded window,
  and answers `committed`, `stop-failed`, `still-waiting` or, once the dispatch has been silent
  past the ledger's stale threshold, `stalled` with the repair for that runner (inspect the child,
  message it or stop it and dispatch again). The Antigravity `next` object names this wait as the
  required step after `invoke_subagent`, replacing the hint (WP-4, WP-10).
- C. Refuse the silent turn end. The provider-neutral stop suggestion learns one more case: this
  session has a governed dispatch that has neither returned nor been waited for in the last
  window. The stop adapters turn that into one bounded continuation with the wait command
  (`plugins/pipeline-core/hooks/antigravity-stop-hook.mjs:4` translates stop suggestions for
  Antigravity). Whether the Antigravity Stop event can hold a turn is not established; WP-4 step 0
  probes it. Without it, B still bounds the stall to one window because the wait runs in-turn.

**Test:** `capture-evidence.test.mjs`: a command that never exits, and one whose grandchild holds
the output pipe, both end within the bound with `CAPTURE-TIMEOUT` and a written evidence file; an
explicit `--timeout` still wins. `dispatch-briefing.test.mjs`: the generated check lines carry the
wrapper and the bound. `wait-host-commit.test.mjs`: a pending dispatch older than the threshold
with no activity answers `stalled` with the runner's repair; a live one answers `still-waiting`;
an Antigravity fixture is included. `stop-suggest.test.mjs`: a session with an unreturned,
unwaited governed dispatch gets the continuation once, and never a second time for the same
dispatch.

**Expected saving:** the measured stall was 21,646 s. With A the RED run ends after at most
600 s and the child continues by itself. With B and C a child that is silent for any other reason
is noticed after at most one stale window (20 minutes) instead of when the PO asks.

**Risk:** a legitimately long suite is cut off (mitigation: the bound is printed in the briefing,
settable per package, and a timeout is a typed result, not a silent failure). Killing a process
tree differs between POSIX and Windows and needs its own test on both. A stop-side continuation
can loop; it is bounded to one per dispatch, as the fan-out governor already does for its blocks.

**Dependencies:** WP-3 uses the flag contract of WP-2; WP-10 uses the answer contract of WP-4.
Both contracts are frozen in "Interfaces frozen before Wave 1" below.

## S2 — Serial Goldfish chains and dispatch-binding failures

Forensic source: Codex report sections 3 (sinks 2 and 4) and 5; Claude report section 2 (gap 5)
and section 3 (sinks 1 and 5); agy report section 3 (sink 2); synthesis item 2.

**Forensic claim status:** for the Codex binding failure the mechanism is confirmed in the
source; that it is what fired in the measured run is inferred from timing. Partly confirmed for
the serial chains: the order comes from the product's own module
dependencies, which the Pipeline enforces by design; what the Pipeline adds is a fixed cost per
link.

**Root cause:**

1. Codex binding is ambiguous by construction when two dispatches are prepared at once. A started
   child is matched to a prepared dispatch by session, agent type, model and age only
   (`plugins/pipeline-core/lib/native-goldfish-host-state-part-1.mjs:353-358`); the start event
   carries no dispatch id. With more than one unclaimed prepared state the match is refused
   (`plugins/pipeline-core/lib/native-goldfish-host-state-part-1.mjs:363`), and the child runs
   unbound. Every Goldfish of a wave has the same native agent type and model, and a prepared
   state stays open for 300 s (`plugins/pipeline-core/lib/native-goldfish-host-state-part-1.mjs:64`).
   Because the orchestrator needs about 100 s to emit each spawn (S3), preparing a wave ahead
   always leaves several unclaimed states inside one window. The preparation does not refuse
   that situation; it only reuses an identical prepared state
   (`plugins/pipeline-core/lib/native-goldfish-host-state.mjs:168-169`). The Codex report did not
   verify which code fired in the run (its section 4), so the match between this mechanism and
   the measured failure rests on the timing of the three spawns.
2. A route mismatch is found after the spawn, not at preparation. The host commit authority
   refuses a dispatch whose model or effort differs from the configured default route
   (`plugins/pipeline-core/lib/native-goldfish-host-state-part-1.mjs:680`). The Codex report's
   storage-recovery episode shows that code after a spawn. Whether the preparation step can see
   the same facts is not established; WP-6 step 0 reads the call path.
3. A dependent slice cannot be prepared while its dependency runs. The build needs the integrated
   slice ids and refuses a module whose dependency has no accepted result
   (`plugins/pipeline-core/scripts/dispatch-briefing.mjs:71-85`,
   `plugins/pipeline-core/skills/pipeline-start/references/happy-path.md:88`). The briefing is
   bound to the candidate commit and tree and survives a moved HEAD only when the new commits are
   disjoint from its paths and check dependencies
   (`plugins/pipeline-core/lib/native-goldfish-host-state.mjs:150-156`), which a dependent module
   is not. So each link of a chain pays a full build, launch and bootstrap after the previous
   host commit. This is intended; it is the per-link cost that is high.
4. A wave's briefings are built one process per package
   (`plugins/pipeline-core/scripts/prepare-dispatch.mjs:115`), each entering the session registry
   on its own. On Windows one registry lock cycle takes 60 to 100 s
   (`plugins/pipeline-core/lib/native-goldfish-host-state-part-1.mjs:375`), which matches the four
   builds landing about two minutes apart in the Claude report (gap 5). The lock as the cause of
   that serialization is an inference from this comment, not measured.

**Evidence:** the citations above; the Codex timing of the three unbound spawns inside one bind
window is in Codex report section 5.

**Change:**

- A. Codex launch handshake (WP-6): `codex-native-dispatch-prepare.mjs` refuses a second prepare
  while this session holds an unclaimed prepared state of another dispatch, with the code
  `CODEX-PREPARE-UNCLAIMED-PENDING` and the repair "spawn the prepared dispatch first; workers run
  in parallel, only the handshake is one at a time". Refused operations leave no state, as today.
  With S3 fixed the handshake takes seconds, so a wave of four starts within about a minute and
  still runs in parallel.
- B. Check the configured route at preparation (WP-6), so a model or effort mismatch is refused
  with its repair before any spawn.
- C. Build a wave in one process (WP-10): `prepare-dispatch.mjs goldfish` accepts several
  `--package` values of one wave, probes all, enters the registry once and prints one `next` per
  package. Failures are reported per package; a package that fails does not hold back the others.
- D. No change to the dependency gate. An advisory at slice-proposal time that names the longest
  dependency chain belongs to the design review, not to this candidate (listed under "Deliberately
  not planned").

**Test:** `native-goldfish-host-state.test.mjs`: two unclaimed prepared states of one session and
type still refuse the bind (the rule stays). `guard-dispatch-native-worker.test.mjs`, which
already covers the Codex prepare step: the new prepare refusal prevents that state from arising
(second prepare refused, first spawn binds, second prepare then succeeds), a prepared state
whose window passed does not block, and a route mismatch is refused at preparation.
`prepare-dispatch.test.mjs`: a three-package wave call returns three `next` entries from one
registry entry (counted through the injected lock seam), and one invalid package is reported
without dropping the other two.

**Expected saving:** Codex: the abandoned first attempt (about 4.5 min of workers) plus the
re-dispatch delay (about 7 to 12 min), and the 14 min storage-recovery episode. Claude on Windows:
the four-way build drops from 509 s to roughly one build, about 6 min per wave. The chain depth
itself is unchanged.

**Risk:** A adds a refusal on a path that works today for a single dispatch; the repair must be
runnable by the agent in one step, and a prepared state whose window passed must not block the
next prepare. C changes how failures of one package surface; the per-package result must keep the
code and repair of the single-package form.

**Dependencies:** A is far more useful once S3 is fixed (same package). C needs the collected
validation of WP-3.

## S3 — Codex re-emits the large briefing on every spawn

Forensic source: Codex report section 3 (sink 1); synthesis item 3.

**Forensic claim status:** confirmed. The preparation step hands the whole briefing back as the
spawn message and tells the orchestrator to pass it unchanged.

**Root cause:** `codex-native-dispatch-prepare.mjs` returns `spawn_agent.message` as the complete
briefing text and instructs "exactly spawn_agent.message (the verified briefing bytes)"
(`plugins/pipeline-core/scripts/codex-native-dispatch-prepare.mjs:124-128`). The model must
therefore generate about 5,000 output tokens per spawn. Nothing on the Pipeline side needs those
bytes to travel through the model: the admission already ran on the file
(`plugins/pipeline-core/scripts/codex-native-dispatch-prepare.mjs:98-102`), and the start binding
does not read the message (`plugins/pipeline-core/lib/native-goldfish-host-state-part-1.mjs:353-358`).
A by-reference route exists, but only for a direct Claude call, where the PreToolUse hook swaps
the pointer for the verified file text
(`plugins/pipeline-core/hooks/guard-dispatch.mjs:494-518`,
`plugins/pipeline-core/lib/briefing-file-reference.mjs:2-6`); every other carrier is refused with
`DBG-REF-CARRIER` (`plugins/pipeline-core/hooks/guard-dispatch.mjs:506`). Codex runs no PreToolUse
hook for the spawn (`plugins/pipeline-core/skills/pipeline-start/references/happy-path.md:94-97`),
so there is no place to swap the text before the child starts.

The same class exists on Antigravity: the launch answer says the prompt is "the briefing file
verbatim" (`plugins/pipeline-core/scripts/prepare-dispatch.mjs:142`), and the Critic carrier text
says the Antigravity and Codex carriers carry the full text
(`plugins/pipeline-core/scripts/prepare-dispatch.mjs:326-330`). The agy report shows one such
re-emission of about 8,700 output tokens (section 4).

**Evidence:** the citations above.

**Change:** WP-6 for Codex, WP-12 for Antigravity.

- Codex: the prepare step returns a short spawn message (the generator marker line, the pointer
  line with path and digest, and one fixed sentence: read this file and follow it as your whole
  briefing). The prepared state records the briefing digest. Two delivery routes, chosen by a
  probe in step 0:
  1. the SubagentStart hook, which already speaks to a started child (an unprepared worker gets a
     notice today), hands the bound child the verified file text as start context; or
  2. the child reads the file itself as its first act, and the role contract for the Codex worker
     says a pointer briefing is the briefing.
  Route 1 is preferred because the child then cannot read a changed file. If the host limits the
  size of start context, route 2 applies, with the digest checked again at SubagentStop before
  the host commit (the file must still match the prepared digest).
- Antigravity: the invoke hook exists, but whether it can replace the prompt is not established.
  WP-12 step 0 probes it. If it can, the Claude pointer route is opened for this carrier. If not,
  route 2 above applies with the same stop-side digest check.
- The dispatch guard is not changed for this. On Codex the admission keeps running on the full
  file text inside the prepare step, which feeds the guard itself
  (`plugins/pipeline-core/scripts/codex-native-dispatch-prepare.mjs:98-102`), so the guard never
  sees a pointer and `DBG-REF-CARRIER` stays as it is for the Claude hook path.

**Test:** `guard-dispatch-native-worker.test.mjs` and the Codex cases of
`native-goldfish-host-state.test.mjs`: the prepared answer's message is under 400 characters and
names the digest; a briefing file changed after preparation is refused at the stop with a typed
code and no commit; an unprepared pointer is refused. `antigravity-pretool-guard.test.mjs`: the
pointer prompt is admitted only for a prepared request whose file digest matches.

**Expected saving:** Codex 1,380 s over 13 spawns in the measured run (about 100 s each), plus
the output tokens. Antigravity: about 60 to 90 s per dispatch (estimate from one measured case).

**Risk:** this changes what "verified briefing bytes" means on Codex: integrity moves from "the
model retyped it" to "the file matches the recorded digest". That is a stronger check, but it is
a change at a trust boundary and needs the PO's decision (PO decision 3). A child that ignores the
pointer does no governed work; the stop then finds no valid return, which is today's behaviour
for an unusable child.

**Dependencies:** none for Codex. The Antigravity half depends on its probe.

## S4 — Critic round failures and redo loops

Forensic source: Claude report section 3 (sink 3) and section 4 (`CSM-CHILD-MISSING`); agy report
section 3 (sinks 3 and 5); Codex report section 3 (sink 3); synthesis item 4.

**Forensic claim status:** confirmed for the Claude merge loop. Partly confirmed for the wrong
commit reference on Antigravity: the route that lets it happen is in the source, the actual typing
error is not established. The four Codex rounds are real findings and corrections, not a Pipeline
loop.

**Root cause:**

1. A child verdict that says `pass: true` while it lists a briefing violation or a trajectory
   other than "consistent" is classed as unusable
   (`plugins/pipeline-core/lib/critic-split.mjs:433-440`,
   `plugins/pipeline-core/lib/critic-split.mjs:463-469`), and the merge then reports the entry as
   missing (`plugins/pipeline-core/lib/critic-split.mjs:524`,
   `plugins/pipeline-core/scripts/critic-split-merge.mjs:94`). The step from "unusable" to
   "missing" runs through merge-script code that was not read for this plan, so that link is
   inferred from the two ends. The rule itself is sound. The loop comes from the repair. It
   offers two routes: resume the same Critic and have it return `pass false`, or, where it cannot
   be resumed, a fresh Critic "with its unchanged briefing"
   (`plugins/pipeline-core/lib/critic-split.mjs:467`, `plugins/pipeline-core/lib/critic-split.mjs:458`).
   Neither route touches the briefing. When the contradiction is a briefing violation, the
   briefing is the defect: the first route turns the entry into a failed one, the second repeats
   the violation. The measured run took the second (two fresh Critics, a third refusal, the round
   abandoned).
2. What the children flagged was knowable before dispatch. The Claude report links the unusable
   verdicts to missing provenance records after host-commit recoveries (section 3, sink 3; the
   causality is "partly confirmed" there). The Critic preflight resolves the candidate reference
   (`plugins/pipeline-core/scripts/critic-dispatch-preflight.mjs:153`) but, as far as read, does
   not check that every commit of the range has the authorship record a Critic will ask for.
   Whether another step checks this is not established; WP-8 step 0 settles it.
3. On Antigravity and Codex the Critic briefing is retyped by the coordinator. The fill-and-pointer
   route that avoids retyping is for a direct Claude call only
   (`plugins/pipeline-core/scripts/prepare-dispatch.mjs:57`,
   `plugins/pipeline-core/scripts/prepare-dispatch.mjs:326-330`,
   `plugins/pipeline-core/scripts/prepare-dispatch.mjs:336-370`); on Antigravity the coordinator
   replaces the fill values by hand in two places. A retyped 40-character commit id that no longer
   resolves is what the agy Critic reported, and it surfaced only after the child had
   bootstrapped. Whether the Antigravity admission compares the emitted prompt with the prepared
   file is not established; WP-12 step 0 reads it.
4. Secondary: a delta Critic repeats the full bootstrap reading for a small delta (agy report
   section 3, sink 5). Not analysed further here; listed under "Deliberately not planned".

**Evidence:** the citations above.

**Change:**

- A. Route by cause (WP-7). The unusable-child refusal names its contradiction reasons as data.
  When they include a briefing violation, the repair is: correct the named briefing input, fill
  that entry's briefing again and run that one entry again in the same packet; the "unchanged
  briefing" route is offered only when the contradiction does not involve the briefing. The merge
  reports such an entry with the child's own violation text instead of only "missing".
- B. Catch it before dispatch (WP-8). The preflight gains a read-only check list for what a
  Critic reports as a briefing violation: every commit reference of the request resolves to a
  commit; every commit of the review range carries its authorship record; every evidence path
  exists at the candidate. A failure is a typed refusal with all failing items at once.
- C. No retyping on any carrier (WP-10, WP-12). `critic-fill` writes the filled file for every
  runner. On Antigravity and Codex the request skeleton takes its prompt from that file inside
  the prepare script, and the admission refuses a prompt whose digest differs from the filled
  file, so a typing error costs seconds, not a Critic bootstrap. Where S3's pointer route is
  available for the carrier, the Critic uses it too.

**Test:** `critic-split.test.mjs` and `critic-split-merge.test.mjs`: a child with `pass: true`
plus a briefing violation yields the briefing-repair route and never the unchanged-briefing route;
a child with `pass: true` plus a major finding keeps today's route; the merge message names the
entry and the violation. `critic-dispatch-preflight.test.mjs`: an unresolvable reference, a
commit without authorship record and a missing evidence path are reported together in one
refusal. `antigravity-native-dispatch-prepare.test.mjs` and `antigravity-pretool-guard.test.mjs`:
a prompt that differs from the filled file by one character of a commit id is refused before the
child starts.

**Expected saving:** Claude: the abandoned round, 2,037 s upper bound. Antigravity: the failed
part and its serial re-run, about 460 s, plus the retyping time per part.

**Risk:** B must not turn into a second, stricter Critic: it checks existence and resolution
only, never content. A new hard refusal before a Critic needs a repair the agent can run
(PO decision 4). A changes a repair text that tests may pin.

**Dependencies:** C depends on WP-12's probe and shares the prepare surface with WP-10.

## S5 — Host-commit path mismatch recovery

Forensic source: Claude report section 4 (`AGY-HOST-COMMIT-PATH-MISMATCH`,
`NATIVE-HOST-COMMIT-DIFF-CHECK`) and section 6; synthesis item 5.

**Forensic claim status:** partly confirmed. The mechanism that produces the refusal and the
reason it is found too late are in the source. Which paths were extra or missing in the seven
measured cases is not established: the transcript did not carry them, and the run's stop
diagnostics were not available to this analysis.

**Root cause:**

1. The admission requires the actual change set to equal the claimed one exactly. The actual set
   is every tracked change plus every new untracked file, minus the result file and the paths of
   in-flight siblings (`plugins/pipeline-core/lib/agy-host-commit-admission.mjs:165-167`); any
   difference is the mismatch (`plugins/pipeline-core/lib/agy-host-commit-admission.mjs:174-177`).
2. The briefing tells the Goldfish that its RED evidence file "is not a changed path"
   (`plugins/pipeline-core/lib/dispatch-briefing-build.mjs:423`). The admission has no exemption
   for that file: an untracked evidence file that the Goldfish correctly leaves out of
   `changedPaths` is an extra path. Sibling exemptions cover a sibling's allowed paths only
   (`plugins/pipeline-core/lib/native-goldfish-host-state-part-2.mjs:133-138`), so a sibling's
   evidence file in a shared tree is an extra path too. This fits the first wave of four parallel
   slices producing four mismatches and the recovery ending in a RED-evidence commit (Claude
   report section 4), but it is an inference until the recorded detail of one case is read.
3. The mismatch is found when the Goldfish is gone. The check before the hand-back validates the
   form of the return against the binding only
   (`plugins/pipeline-core/lib/native-goldfish-host-finalizer.mjs:189-211`); the path comparison
   runs at the stop (`plugins/pipeline-core/lib/native-goldfish-host-finalizer.mjs:555-557`).
   The coordinator then runs the recovery plan and apply, 36 to 49 s per call on Windows.
4. The coordinator is told little. The admission returns the extra and missing paths, and the
   stop record keeps up to five of each
   (`plugins/pipeline-core/lib/native-goldfish-host-finalizer.mjs:298-305`), but the wait answer
   prints a general sentence (`plugins/pipeline-core/scripts/wait-host-commit.mjs:74`). Whether
   the paths reach that message in every case is not established.

**Evidence:** the citations above.

**Change:**

- A. Compare paths while the Goldfish is alive (WP-5). The check before the hand-back runs the
  same admission read-only against the claimed `changedPaths`. A mismatch refuses the hand-back
  with the code and the bounded extra and missing paths, within the existing refusal limit, so
  the Goldfish corrects its claim or removes a stray file itself. The stop-side check stays as it
  is. The check today serves the Claude hand-back tool only; the Codex and Antigravity final
  returns have no such point, and for them B and C carry the fix.
- B. One rule for the evidence file (WP-5, WP-3). The declared RED evidence path of a governed
  dispatch, of this dispatch and of in-flight siblings, is exempt from the "new untracked file"
  set, in the same way as the result file. The briefing sentence stays true.
- C. Say what differed (WP-4). `wait-host-commit.mjs` prints the code and the extra and missing
  paths of a stop failure, then the recovery command.

**Test:** `agy-host-commit-admission.test.mjs`: an untracked declared evidence file of the own
dispatch is not an extra path; any other untracked file still is.
`native-goldfish-host-state-fanout.test.mjs`: the declared evidence file of an in-flight sibling
is a foreign path, and that of a released sibling is not.
`native-goldfish-host-finalizer.test.mjs`: a hand-back whose claim omits a changed file is
refused with that file named; after the correction it is allowed; after the refusal limit it is
allowed and the stop records the failure as today. `wait-host-commit.test.mjs`: a stop failure
with detail prints the paths.

**Expected saving:** about 1,019 s of recovery plus 128 s for the diff-check case in the
measured run, and the 17 recovery calls.

**Risk:** the admission is a trust boundary. B widens what may sit untracked beside a commit by
exactly one declared path per dispatch; it must match the declared path literally, never a
pattern. A must stay read-only and must never trap a worker (the existing limit and allow-on-fault
behaviour are kept).

**Dependencies:** WP-3 only if the briefing wording changes; B is designed so that it does not.

## S6 — Pre-Critic deterministic evidence reruns

Forensic source: Claude report section 3 (sink 4) and section 4 (`CDP-EVIDENCE-REQUIRED`,
`CCA-DETERMINISTIC-*`); synthesis item 6.

**Forensic claim status:** partly confirmed. The preparation needs a deterministic check result
bound to the candidate and gets it by running the check again; the longest part of the measured
cycle (1,453 s) was the repair of a flaky product test, which the Pipeline did not cause.

**Root cause:**

1. The first Critic preparation without evidence is refused, and the route that produces the
   evidence in one command is named only inside that refusal
   (`plugins/pipeline-core/scripts/critic-dispatch-preflight.mjs:185`,
   `plugins/pipeline-core/scripts/critic-dispatch-preflight.mjs:521-532`). The happy path does
   name the `--label` form (`plugins/pipeline-core/skills/pipeline-start/references/happy-path.md:110`),
   so this is a round trip the agent could have avoided; the refusal is the place it learned it.
2. The diagnostic evidence is a fresh run of whatever command the agent names, and it must pass
   (`plugins/pipeline-core/lib/critic-course-admission.mjs:639-640`,
   `plugins/pipeline-core/lib/critic-course-admission.mjs:27`,
   `plugins/pipeline-core/lib/critic-course-admission-support.mjs:70`). The agent named the whole
   suite (133 s). The same suite had just run green inside the last Goldfish and runs again in
   the close Verify (S7). The Pipeline has a receipt store keyed by candidate commit and tree
   (`plugins/pipeline-core/lib/verify-resume.mjs:163-183`), but the diagnostic evidence does not
   use it, so each consumer pays for its own run.
3. A project without Verify areas gets one whole-project suite
   (`plugins/pipeline-core/scripts/verify-evidence-producer.mjs:551-553`) whose arguments carry a
   fresh random token on every call
   (`plugins/pipeline-core/scripts/verify-evidence-producer.mjs:524`,
   `plugins/pipeline-core/scripts/verify-evidence-producer.mjs:543`). Whether that token enters
   the receipt identity, and so defeats reuse for exactly the long suite, is not established; the
   `resume-plan.json` each run writes (`plugins/pipeline-core/scripts/verify-journal.mjs:634-636`)
   records the reason per suite and settles it (WP-9 step 0).

**Evidence:** the citations above.

**Change:**

- A. Offer the one-command route before the refusal (WP-8): the plain `critic` preparation
  without evidence answers with the exact `--label` command for the project's configured check
  instead of a bare refusal list, as its first repair line.
- B. One run per candidate tree (WP-9, shared with S7): the diagnostic evidence command can take
  its result from a Verify receipt of the same candidate commit and tree, and the candidate Verify
  can reuse the diagnostic run's receipt, when suite identity, inputs and environment contract
  match. The existing drift rules decide; no new trust rule is added.
- C. A red deterministic check stays red. A "rerun once and label flaky" diagnostic is possible
  but is a policy question (PO decision 5); the default plan does not include it.

**Test:** `critic-dispatch-preflight.test.mjs`: the no-evidence answer carries the runnable
one-command route first. `verify-evidence-producer.test.mjs`: a second producer call on an
unchanged candidate reuses the product suite's receipt, and a changed tree does not.

**Expected saving:** one refusal round trip (about 40 s plus the repair reading) and one suite
run per Critic preparation (133 s in the measured project). The 1,453 s fix dispatch is outside
the Pipeline.

**Risk:** reuse can hide a flaky test that passed once. The existing `--no-reuse` switch stays,
and the release mode keeps running everything.

**Dependencies:** B is the same mechanism as S7 and is built in the same package.

## S7 — Double Verify in finish-feature --one-shot

Forensic source: Claude report section 1 (P9 note), section 2 (gaps 28 and 29) and section 4
(`ONESHOT-*`); synthesis item 7.

**Forensic claim status:** confirmed, and by construction: the close runs the candidate Verify
on every call before the acceptance, and its own stop text announces the next run.

**Root cause:** the candidate Verify runs unconditionally on each call that reaches the
acceptance step (`plugins/pipeline-core/scripts/finish-feature.mjs:639`). The call then stops for
the signature, and the stop text says the rerun discards the uncommitted outputs and "runs the
Verify again on the same candidate" (`plugins/pipeline-core/scripts/finish-feature.mjs:687`; the
chat-mode stop says the same at `plugins/pipeline-core/scripts/finish-feature.mjs:692`). The
discard is the first thing the rerun does (`plugins/pipeline-core/scripts/finish-feature.mjs:549-550`).
So the designed minimum is two Verify runs per close: one before the question, one after the
signature. The same stop text invites a further rerun to put a started-note or an open check
into the signed card, "which prints a new request"; that is a third run. The measured run shows
two runs before any signature (236 s and 227 s), which fits the note rerun; the report marks the
redundancy "partly confirmed". The text promises that the producer "may reuse the suite
receipts"; both runs took about 3 minutes, so reuse did not shorten them. The likely reason is
the per-call token on the whole-project suite (S6, item 3); not established.

**Evidence:** the citations above, and `plugins/pipeline-core/lib/verify-resume.mjs:163-183` for
the reuse rules that should have applied to an unchanged candidate.

**Change:** all in WP-9.

- A. Do not verify the same candidate twice inside one close. When a call finds the evidence of
  an earlier call of this close and it binds the same candidate commit, tree and Critic packet,
  passed, and still matches the private Critic/Verify lifecycle receipt, the close keeps it and
  skips the Verify stage; it discards only what the new call rewrites. Any difference, or a
  missing or unreadable receipt, runs the Verify as today.
- B. A note or an open check does not need a Verify. The call that only changes the text of the
  request (started-note, open checks) rewrites the request and stops; it takes path A.
- C. Make receipt reuse real for the whole-project suite on an unchanged candidate, after step 0
  has named the drift reason (shared with S6).
- The stop texts are corrected to say what the rerun will do.

**Test:** `finish-feature.test.mjs`: three calls on one candidate (first stop, note rerun, proof
rerun) invoke the Verify producer once (counted through the injected runner); a new commit
between the calls invokes it again; evidence that does not match the private receipt invokes it
again; a decline still discards the outputs. `verify-evidence-producer.test.mjs`: as in S6.

**Expected saving:** 227 to 236 s per avoided run on the measured project: one avoided run before
the signature and one after it, about 4 to 8 minutes per close.

**Risk:** this changes what the acceptance signature rests on: a Verify run before the signature
instead of one after it, on the identical commit and tree. The signature already names exactly
that commit and tree, and the tree must not change between signature and rerun. It is still a
gate-evidence change and needs the PO's decision (PO decision 1). Reuse must never accept
evidence that is only a file in the work tree; the private receipt is the anchor.

**Dependencies:** none outside its package.

## S8 — Dispatch-preparation stop cascades

Forensic source: agy report section 4; Claude report section 4 (`DBG-MODULE-SLICE-ID`);
synthesis item 8.

**Forensic claim status:** confirmed. Package validation is staged, and each stage refuses by
itself.

**Root cause:** `validateBriefingPackage` refuses at once on an unknown key and on a wrong schema
value (`plugins/pipeline-core/lib/dispatch-briefing-build.mjs:96-106`) before it starts the part
that collects every field problem into one answer
(`plugins/pipeline-core/lib/dispatch-briefing-build.mjs:107-115`). Path existence is a further,
separate refusal (`plugins/pipeline-core/lib/dispatch-briefing-build.mjs:223`). An agent that
writes a package from memory therefore meets one stop per stage: the measured order (argument,
unknown key, missing field, missing path twice) is the order of the code. Two things stay open.
The happy path says the one-command verb probes "all failures at once"
(`plugins/pipeline-core/skills/pipeline-start/references/happy-path.md:75`), which the staged
validation above contradicts for these classes; whether the probe collects more than the
validator does is not established. And the checks behind two of the measured codes
(`DBG-PATH-INVALID`, `DBG-AC-ROW-MISSING`) were not located in the generator. WP-3 step 0
settles both. The comment at line 107 states the intent "one answer lists all
repairs"; the stages before and after it do not follow it. There is also no command that writes a
valid package: the preparation verbs are goldfish, critic, critic-fill, critic-pointer,
design-review and reader-review (`plugins/pipeline-core/scripts/prepare-dispatch.mjs:589`). After
five stops the agent assembled the briefing by hand and met the generator-only refusal
(`plugins/pipeline-core/lib/dispatch-briefing-build.mjs:393`).

**Evidence:** the citations above.

**Change:**

- A. One answer for all package defects (WP-3): unknown keys, schema, field, path-existence and
  acceptance-row problems are collected and returned together, each with its code and repair.
  Checks that cannot run because an earlier field is unusable are listed as "not checked yet",
  the form the Critic preflight already uses for later steps.
- B. A package writer (WP-3 for the function, WP-10 for the verb): `prepare-dispatch.mjs package`
  writes a valid package for a queue row, a module slice or a correction of named Critic
  findings, with the values it can derive (ids, paths, check, criterion locator) filled and the
  rest marked as fill slots. The agent edits values and never invents keys.
- C. The generator-only refusal names that verb as its repair.

**Test:** `dispatch-briefing.test.mjs`: a package with an unknown key, a missing field and a
missing path gets one answer naming all three; the codes of the single-defect cases are
unchanged. `prepare-dispatch.test.mjs`: the written package passes the probe unchanged for a
module slice and for a correction; an unknown source is refused with the list of sources.

**Expected saving:** about 560 s in the measured run (158 s and 404 s), and about 2,100 wasted
output tokens for the hand-built attempt.

**Risk:** tests and documentation may pin the first-defect behaviour or the exact refusal text.
The single-defect answers keep their codes so that pins on codes hold.

**Dependencies:** WP-10 wires the verb that WP-3 implements.

## S9 — Usage-ledger timeline misclassification

Forensic source: synthesis "Ledger defects found"; Claude report section 5; Codex report sections
1 and 6; agy report sections 0 and 6.

**Forensic claim status:** confirmed, all three defects, each with its line.

**Root cause:**

1. In-turn signature waits are counted only from a `pipeline.signed-proof-wait.v1` line found in
   a tool result paired to its call
   (`plugins/pipeline-core/lib/usage-ledger-core.mjs:168-177`,
   `plugins/pipeline-core/lib/usage-ledger-core.mjs:223-225`,
   `plugins/pipeline-core/lib/usage-ledger-core.mjs:276-277`). The Pipeline's own wait instruction
   tells the agent to start the wait as a background shell call and end the turn
   (`plugins/pipeline-core/lib/signed-proof-wait.mjs:174`). A background command's output does not
   come back as the paired tool result, so on Claude the ledger saw none of it (0 counted). On
   Codex the agent polled the wait through its own script, which kept only the last result, so
   only some payloads reached the rollout (1,161 s of 4,795 s). The payload is the wrong anchor:
   the time is in the timestamps.
2. Every gap between the last response of a turn and the next human message is human wait
   (`plugins/pipeline-core/lib/usage-ledger-core.mjs:345-348`). The ledger does not ask whether a
   subagent or background task of that turn was still running. So a stalled child (agy, 21,646 s)
   and a still-running Critic (Claude, 200.6 s) count as PO wait.
3. Gross time is first to last timestamp of the file
   (`plugins/pipeline-core/lib/usage-ledger-core.mjs:333-334`) and net is gross minus human wait
   (`plugins/pipeline-core/lib/usage-ledger-core.mjs:386-387`). The idle time before the first
   human message and after the last turn is measured
   (`plugins/pipeline-core/lib/usage-ledger-core.mjs:373-377`) but never subtracted, so it counts
   as agent time.

**Evidence:** the citations above.

**Change:** all in WP-1.

- A. Signature waits by interval: a wait window opens at the call that starts `proof-wait.mjs`
  and closes at its paired result, or, for a background start, at the completion notice of that
  task or the next proof-wait call. Overlapping windows are merged. The payload's `waitedSeconds`
  is used only as a cross-check. A printed signing command followed by a turn end stays a
  between-turn wait as today.
- B. A new class, agent-side wait: a between-turn gap in which a dispatch or background task
  started in that turn has no recorded return is not human wait. It is reported as
  `unattendedMs`, with the count of open children, and excluded from both human wait and net.
  Where the format does not record child starts and returns, the field is `n/a`, never a guess.
- C. Net is the sum of turn durations minus in-turn signature wait. Time before the first human
  message and after the last turn is reported as its own line and is neither human wait nor net.
- The text and JSON outputs gain the new lines; `pipeline.usage-timeline.v1` gets added fields
  only. The forensics reference describes the classes.

**Test:** `usage-ledger.test.mjs`, one fixture per runner format: a background proof-wait with a
completion notice (Claude form) counts its full interval; a polled wait with only the last
payload (Codex form) counts the interval from first call to last result; a turn that ends with a
launched child and no return yields `unattendedMs` and no human wait for that gap (Antigravity
step form and Claude form); a file with idle time before the first prompt and after the last
turn reports both outside net. The existing cases keep their totals where no new class applies.

**Expected saving:** none in run time. It makes the net figure correct, which is the measure the
other packages are judged by; the three corrected totals in the synthesis are the regression
targets (within the tolerance the fixtures allow).

**Risk:** detecting "a child is still running" differs per transcript format and may be
impossible on some; the rule "not recorded means n/a" must hold. Totals of earlier reports change;
the reference must say from which version.

**Dependencies:** none. It should land first so that the next greenfield run is measured with it.

## S10 — Windows Agent-launch hook latency (optional)

Forensic source: Claude report section 3 (sink 5); synthesis item 2. Known and accepted by the PO;
planned only as a measurement.

**Forensic claim status:** not established. The 90 to 102 s per launch is measured; its split
across phases is not.

**Root cause:** not established. What the source shows: private-state reads on Windows verify
access control through PowerShell child processes; the result is memoized per process and
batched per directory (`plugins/pipeline-core/lib/windows-private-state.mjs:257-265`,
`plugins/pipeline-core/lib/windows-private-state.mjs:366-368`). Each hook is a new process, so
the memo starts empty every time; one ledger evaluation was measured at four PowerShell starts
(`plugins/pipeline-core/hooks/stop-fanout.mjs:36-41`), and a registry lock cycle at 60 to 100 s
(`plugins/pipeline-core/lib/native-goldfish-host-state-part-1.mjs:375`). A cache that outlives the
process would trade a security property (a fresh observation of the access control) for speed and
is not proposed.

**Evidence:** the citations above; per-process counters already exist
(`plugins/pipeline-core/lib/windows-private-state.mjs:224`).

**Change:** WP-11, optional, measurement only. The dispatch guard writes one bounded timing
record per run on Windows (phase names, milliseconds, native observation counts from the existing
counters) into the private diagnostics directory, and a read-only report command prints the
split. A fix is planned only from that record.

**Test:** `guard-dispatch.test.mjs`: with the platform seam set to Windows the record is written
with the closed set of phase names and no path or identifier in it; on other platforms nothing is
written.

**Expected saving:** none by itself. The measured ceiling is about 1,357 s per run of that size.

**Risk:** a guard that writes diagnostics must stay fail-open for the write and must not add
measurable time.

**Dependencies:** none. Lowest priority.

## Work packages

Rules for every package: test-first; cases go into the existing test file named in the write
scope (all of them exist at the candidate), so no suite registration is needed; no file of a
package may pass 1000 lines (several of these files are large: check `wc -l` first and move new
logic into the package's own new module where needed, which then belongs to that package's write
scope and is listed in the report); a protected path (see `templates/prompts/agent-obligations.md`
section 2) is never in a write scope here.

### WP-1 — Ledger timeline classes

**Sinks:** S9
**Write scope:** `plugins/pipeline-core/lib/usage-ledger-core.mjs`, `plugins/pipeline-core/scripts/usage-ledger.test.mjs`, `plugins/pipeline-core/skills/pipeline-start/references/transcript-forensics.md`
**Depends on:** nothing.
**Content:** S9 changes A to C. Step 0: build the four fixtures from the shapes the reports
describe (no real transcript content).
**Tier:** implementor. **Risk class:** low.

### WP-2 — Bounded evidence capture

**Sinks:** S1
**Write scope:** `plugins/pipeline-core/scripts/capture-evidence.mjs`, `plugins/pipeline-core/scripts/capture-evidence.test.mjs`
**Depends on:** nothing.
**Content:** S1 change A, the process half: default bound, process-tree end on POSIX and
Windows, `CAPTURE-TIMEOUT`, evidence file written on timeout.
**Tier:** implementor. **Risk class:** medium (process handling on two platforms).

### WP-3 — Briefing generator: bounded checks, collected validation, package writer

**Sinks:** S1, S5, S8
**Write scope:** `plugins/pipeline-core/lib/dispatch-briefing-build.mjs`, `plugins/pipeline-core/scripts/dispatch-briefing.mjs`, `plugins/pipeline-core/scripts/dispatch-briefing-support-1.mjs`, `plugins/pipeline-core/scripts/dispatch-briefing.test.mjs`, `templates/prompts/goldfish-task.md`
**Depends on:** the flag contract of WP-2 (frozen below); no code dependency.
**Content:** S1 change A, the text half (check lines printed in the bounded form, optional
package field `checkTimeoutSeconds`); S8 changes A and C and the function of B; S5 wording only
if WP-5 needs it. Step 0: find the pins on generated briefing text and on first-defect behaviour.
**Tier:** deep (many consumers of the generated text). **Risk class:** medium.

### WP-4 — Coordinator wait and stop-side watchdog

**Sinks:** S1, S5
**Write scope:** `plugins/pipeline-core/scripts/wait-host-commit.mjs`, `plugins/pipeline-core/scripts/wait-host-commit.test.mjs`, `plugins/pipeline-core/hooks/stop-suggest.mjs`, `plugins/pipeline-core/hooks/stop-suggest.test.mjs`, `plugins/pipeline-core/hooks/antigravity-stop-hook.mjs`
**Depends on:** nothing.
**Content:** S1 changes B and C; S5 change C. Step 0: probe whether the Antigravity Stop event
can continue a turn; record the answer in the report. The stale threshold is read from the
fan-out ledger's existing constant, not redefined.
**Tier:** deep (hook behaviour on three runners). **Risk class:** high (guardrail surface).

### WP-5 — Host-commit admission before the hand-back

**Sinks:** S5
**Write scope:** `plugins/pipeline-core/lib/agy-host-commit-admission.mjs`, `plugins/pipeline-core/lib/agy-host-commit-admission.test.mjs`, `plugins/pipeline-core/lib/native-goldfish-host-finalizer.mjs`, `plugins/pipeline-core/lib/native-goldfish-host-finalizer.test.mjs`, `plugins/pipeline-core/lib/native-goldfish-host-state-part-2.mjs`, `plugins/pipeline-core/lib/native-goldfish-host-state-fanout.test.mjs`
**Depends on:** nothing.
**Content:** S5 changes A and B. Step 0: read the recorded detail of one real mismatch if the
coordinator can supply it; otherwise build the evidence-file case from the source reading above
and mark the cause as inferred in the report.
**Tier:** deep. **Risk class:** high (commit admission is a trust boundary).

### WP-6 — Codex launch: handshake, route check, briefing by reference

**Sinks:** S2, S3
**Write scope:** `plugins/pipeline-core/scripts/codex-native-dispatch-prepare.mjs`, `plugins/pipeline-core/hooks/guard-dispatch-native-worker.test.mjs`, `plugins/pipeline-core/lib/native-goldfish-host-state-part-1.mjs`, `plugins/pipeline-core/lib/native-goldfish-host-state.test.mjs`, `plugins/pipeline-core/hooks/native-goldfish-host.mjs`, `plugins/pipeline-core/lib/briefing-file-reference.mjs`
**Depends on:** PO decision 3 for the by-reference half; the handshake and route check need none.
**Content:** S2 changes A and B; S3 Codex half. Step 0: probe on a Codex host whether start
context reaches the child and how large it may be; read where the configured-route check runs.
**Tier:** deep. **Risk class:** high (binding and authority).

### WP-7 — Critic merge: route an unusable child by its cause

**Sinks:** S4
**Write scope:** `plugins/pipeline-core/lib/critic-split.mjs`, `plugins/pipeline-core/lib/critic-split.test.mjs`, `plugins/pipeline-core/scripts/critic-split-merge.mjs`, `plugins/pipeline-core/scripts/critic-split-merge.test.mjs`
**Depends on:** PO decision 4 (same-packet re-run of one entry after a briefing repair).
**Content:** S4 change A. Step 0: read how the merge script turns an unusable child into the
"missing child" refusal, and correct S4 item 1 in the report if it differs from the inference.
**Tier:** implementor. **Risk class:** medium.

### WP-8 — Critic preflight: references, provenance, one-command route

**Sinks:** S4, S6
**Write scope:** `plugins/pipeline-core/scripts/critic-dispatch-preflight.mjs`, `plugins/pipeline-core/scripts/critic-dispatch-preflight.test.mjs`
**Depends on:** nothing. Step 0 checks with `repair-map.mjs` whether the preflight script is a
gate-strength path in this checkout; if it is, the package stops and names the PO step.
**Content:** S4 change B; S6 change A.
**Tier:** deep. **Risk class:** medium.

### WP-9 — One Verify per candidate in the close

**Sinks:** S6, S7
**Write scope:** `plugins/pipeline-core/scripts/finish-feature.mjs`, `plugins/pipeline-core/scripts/finish-feature.test.mjs`, `plugins/pipeline-core/scripts/verify-evidence-producer.mjs`, `plugins/pipeline-core/scripts/verify-evidence-producer.test.mjs`, `plugins/pipeline-core/scripts/critic-diagnostic-evidence.mjs`, `plugins/pipeline-core/lib/critic-diagnostic-evidence.mjs`, `plugins/pipeline-core/lib/critic-diagnostic-evidence.test.mjs`
**Depends on:** PO decision 1.
**Content:** S7 changes A to C and the stop texts; S6 change B. Step 0: produce two producer
runs on one unchanged fixture candidate and read the drift reason per suite from the second
run's resume plan.
**Tier:** deep. **Risk class:** high (gate evidence).

### WP-10 — One-command preparation surface

**Sinks:** S1, S2, S4, S8
**Write scope:** `plugins/pipeline-core/scripts/prepare-dispatch.mjs`, `plugins/pipeline-core/scripts/prepare-dispatch.test.mjs`, `plugins/pipeline-core/skills/pipeline-start/references/happy-path.md`, `plugins/pipeline-core/skills/pipeline-start/references/antigravity-native-dispatch.md`
**Depends on:** WP-3 (collected validation, package writer), WP-4 (wait answer), WP-6 (Codex
prepared answer), WP-12 (Antigravity prompt source).
**Content:** S2 change C (wave build); S8 change B (the `package` verb); S1 change B (the wait as
the required next step on every runner, replacing the hint); S4 change C (fill for every
carrier). The reference pages are brought in line with the new `next` objects.
**Tier:** deep. **Risk class:** medium.

### WP-11 — Windows launch timing record (optional)

**Sinks:** S10
**Write scope:** `plugins/pipeline-core/hooks/guard-dispatch.mjs`, `plugins/pipeline-core/hooks/guard-dispatch.test.mjs`
**Depends on:** PO decision 7. No other package writes the dispatch guard; it runs last because
it is optional and because the timing it records should include the changes of the other waves.
**Content:** S10 change. Measurement only.
**Tier:** implementor. **Risk class:** medium (guard file).

### WP-12 — Antigravity admission: prompt from the prepared file

**Sinks:** S3, S4
**Write scope:** `plugins/pipeline-core/hooks/antigravity-pretool-guard.mjs`, `plugins/pipeline-core/hooks/antigravity-pretool-guard.test.mjs`, `plugins/pipeline-core/scripts/antigravity-native-dispatch-prepare.mjs`, `plugins/pipeline-core/scripts/antigravity-native-dispatch-prepare.test.mjs`
**Depends on:** PO decision 3 for a pointer prompt; the digest comparison needs none.
**Content:** S4 change C, the Antigravity half (the prompt must equal the prepared file); S3
Antigravity half after its probe. Step 0: read what the admission compares today and probe
whether the invoke hook can replace the prompt.
**Tier:** deep. **Risk class:** high (guard).

### Interfaces frozen before Wave 1

So that the packages can run in parallel without reading each other's work:

- Evidence capture: `--timeout <seconds>` stays; without it the bound is 600 s; a timeout exits
  non-zero and prints one line starting `CAPTURE-TIMEOUT`.
- Briefing package: optional integer field `checkTimeoutSeconds` (1 to 3600).
- Wait answer: `status` is one of `committed`, `stop-failed`, `still-waiting`, `stalled`; a
  `stop-failed` answer carries `code`, `extraPaths` and `missingPaths` when known; `stalled`
  carries `repair`.
- Codex prepared answer: `spawn_agent.message` is the pointer form when the route is enabled,
  else the full text as today; a new field says which.
- Package writer: one exported function taking a source (queue row, module slice or correction)
  and returning the package object and its fill slots.

## Wave plan

Write scopes are disjoint across all twelve packages, so the limit on parallel work is the
dependencies and the isolation the dispatching session actually gets.

- **Wave 0 (PO, before any dispatch):** decisions 1, 3 and 4 below, because WP-9, WP-6, WP-12 and
  WP-7 change shape with them. Packages whose decision is open start with the half that needs
  none.
- **Wave 1 (parallel, ten packages):** WP-1, WP-2, WP-3, WP-4, WP-5, WP-6, WP-7, WP-8, WP-9,
  WP-12. None reads another's output; the frozen interfaces above stand in for it.
- **Wave 2 (after Wave 1 is integrated):** WP-10, which wires what WP-3, WP-4, WP-6 and WP-12
  delivered.
- **Wave 3 (optional):** WP-11.
- **After the waves (coordinator):** integrated Verify on the candidate; then the three-runner
  greenfield run, measured with the WP-1 ledger. Acceptance measure per sink: the refusal codes
  and windows named in each section do not recur, and net time per runner is compared with the
  corrected totals in the synthesis.

Order of value if the waves must be cut: WP-2 with WP-4 (the six-hour stall), then WP-6 (Codex,
about 40 minutes), WP-7 with WP-8 (Critic rounds), WP-5, WP-9, WP-3 with WP-10, WP-1 in any case
because it is cheap and makes the next measurement trustworthy.

## Outside Pipeline control

These cost time in the measured runs and cannot be fixed in the Pipeline source. They are listed
so that the next measurement does not count them against the candidate.

- **The host moves a long command to the background (Antigravity).** The Pipeline cannot stop
  that; it can only bound the process (S1 change A) and the wait (S1 change B).
- **Codex has no PreToolUse event for the spawn.** The briefing cannot be swapped before a child
  starts; S3 works around it and S2 keeps the handshake serial for that reason.
- **Codex approval review of escalated calls.** About 5 s per call over 161 calls and one stall
  of about 8 minutes after a review deadline (Codex report section 2, gap 11, and section 3,
  sink 5). The Pipeline can reduce the number of calls, not the review. Its cause is unresolved
  in the report.
- **Model generation time, compaction and a cold prompt cache.** Reducing re-emitted text (S3,
  S4 change C) is the only lever.
- **A lost API connection of a subagent** and the delay before the coordinator reacted (Claude
  report section 2, gap 8; cause not found there).
- **The product's own module dependencies** decide the depth of the Goldfish chain (S2 item 3).
- **A flaky product test** and the correction it needs (S6), and **real Critic findings** with
  their corrections (the four Codex rounds).
- **The PO's absence** during a signature wait. S9 makes it visible as PO wait; nothing shortens
  it.
- **Process start cost on Windows.** S10 measures it; the security checks behind it stay.

## PO decisions

1. **S7, one Verify per candidate in the close.** May the call that carries the signed proof keep
   the Verify evidence produced before the signature, when candidate commit, tree and Critic
   packet are identical and the private receipt still matches, instead of running the Verify
   again? Without this decision WP-9 delivers only the note rerun (S7 change B) and the reuse fix.
2. **S1, the bounds and their force.** Default bound for a check run (proposed 600 s). May the
   stop side hold a turn once while a governed child is unreturned and unwaited, on every runner,
   or is the in-turn wait as a required step enough?
3. **S3, briefing by reference on Codex and Antigravity.** May the child's briefing reach it as a
   verified file (digest recorded at preparation, checked again at the stop) instead of as text
   the orchestrator retypes? This restates a trust-boundary sentence in the dispatch contract.
4. **S4, repair inside the packet.** May one entry be run again in the same Critic packet after
   its briefing was corrected, when the first child's return was unusable because of a briefing
   violation? And may missing provenance become a refusal before dispatch (with an agent-runnable
   repair) instead of a Critic finding?
5. **S6, flaky label.** Should a failed deterministic check be rerun once and labelled flaky as a
   diagnostic (never as a pass)? The plan's default is no.
6. **S2, Codex handshake.** The plan refuses a second prepare while one is unclaimed. The
   alternative, distinct worker types per parallel slot, needs host configuration and is not
   planned; confirm the choice.
7. **S10.** Whether the optional timing record (WP-11) is built in this candidate.
8. **Protected paths.** The plan needs none: every test goes into an existing test file. If a
   package finds that it must add a test file, it needs an entry in `harness/verify-suites.json`
   (protected, TP-13); if WP-4 needs a new hook event wired, that is `hooks.json` (protected,
   TP-4). Either is a stop for that package and a PO step, not something the package does.

### PO answers 2026-11-25

- Decision 1: yes. The signed close call reuses the pre-signature Verify result when candidate
  commit, tree, Critic packet and private receipt are identical; any difference reruns.
- Decision 3: yes. Codex and Antigravity children get the briefing as a verified file (digest
  recorded at preparation, checked again at the stop).
- Decision 4: yes, both. One unusable entry may run again in the same packet after its briefing
  is repaired, and missing provenance is refused before dispatch with an agent-runnable repair.
- Decision 2: the PO asked to validate the bound against long runs (a Full Verify of this
  repository takes close to two hours). Coordinator validation, 2026-11-25:
  - Full Verify (`scripts/full-verify.mjs`, `harness/scripts/verify.mjs`) does not run through
    `capture-evidence`, so S1 change A never bounds it.
  - `lib/critic-diagnostic-producer.mjs:127` calls `captureEvidence` from
    `lib/capture-evidence-core.mjs` and may run a project's whole suite before a Critic. The
    default bound therefore belongs in the Goldfish-facing CLI (`scripts/capture-evidence.mjs`)
    only, never in the core; WP-2 tests that a core call without a timeout stays unbounded.
  - A package may declare a longer `checkTimeoutSeconds`; the cap rises from 3600 s to 14400 s
    so a consumer suite of several hours can be declared rather than cut.
  - The `stalled` answer of S1 change B and the stop continuation of change C are notices with a
    repair, never a kill: a child that is silent because a long foreground run is legitimately in
    progress is inspected, not stopped. Change C holds a turn once per dispatch, as planned.
  - The PO confirmed this adjusted form on 2026-11-25.
- Decision 5: no flaky label; a red check stays red.
- Decision 6: serial Codex handshake (prepare, spawn, claim one at a time; the wave then runs in
  parallel). No worker type per slot.
- Decision 7: WP-11 (Windows launch timing, measurement only) is built in this candidate, last.
- Decision 8 needs no answer: no package plans a protected path.

### Greenfield 070_10 reports (2026-11-25): verified additions and PO answers

Three runner reports of the final happy-path runs (build `9fc580a12`, close and push reached on all
three) were checked finding by finding against the code and earlier decisions by three read-only
scouts; the working table stays outside the repository because it quotes consumer runs.

Correction to WP-2: commit `9eefac5d0` (C55) already put a 180 s default into
`lib/capture-evidence-core.mjs:14`, so `lib/critic-diagnostic-producer.mjs:127` cuts a long project
suite at 180 s, against PO decision 2 (core unbounded). WP-2's write scope gains
`lib/capture-evidence-core.mjs` and its test: the core default returns to unbounded, the 600 s
default moves to the Goldfish-facing CLI, process-tree kill as planned. The PO confirmed this after
the correction of the earlier premise (tile 2026-11-25: core unbounded, CLI 600 s).

Scoping notes before building: F9 applies only where the runner has no host witness for a child's
writes (Antigravity today); on Claude and Codex an orchestrator-attested record comes from a
recovery commit and keeps drawing a Critic warning. F23 is not a Wave-1 slice: recon against
ADR-0101 (stage-0), the "scaffold never blocked" tile, ADR-0113's silent docs/handover/backlog paths
and the pre-first-feature greenfield state comes first, then the successor ADR, then the guard
change. GG-23 admits `git add -A -- <pathspec>` and `git add -u -- <pathspec>` (a named pathspec
other than `.`), refuses the forms without one, and holds on Bash and PowerShell.

Confirmed gaps added to this candidate (small, message or guard level):

| id | Change | Where |
|---|---|---|
| F13 | proof-wait visibility guard re-reads the transcript up to 3 times over about 600 ms before refusing and names the missing token | `lib/guard/po-commands.mjs:182-239` |
| F15 | sign-intent prints the scratch proof path next to the key-dir path; the close names the expected path | `scripts/po-human-approval-part-1.mjs:474-486`, `scripts/finish-feature.mjs:182` |
| F17 | a local-only close with no remote says `no-remote-yet` and the next steps (remote add, promote, scan with remote) | `scripts/finish-feature.mjs:941-943` |
| F18 | the bundle README prints the real stamped bundle path | `lib/audit-bundle.mjs:58,68-70` |
| F8 | critic-split-merge accepts an absolute path inside the repository | `scripts/critic-split-merge.mjs:77-83` |
| F4b | the reservation repair says a returned Goldfish is released by integrating or cancelling its slice | `lib/native-goldfish-host-state-part-2.mjs:829` |
| F26a | the readiness route names the CLI `codex-design-readiness-bootstrap.mjs`, not the library | `scripts/design-course-coordinator.mjs:51`, `agents/readiness-reviewer.md:15` |
| F27 | PowerShell ready-state read verbs admit `dispatch-briefing.mjs probe` | `lib/guard/powershell-dialect.mjs:83` |
| F31 | post-Compact re-ground adds one line when the handover duty is not current | `hooks/post-compact-reground.mjs:318-321` |
| F37 | onboarding precondition names `intake-consent-apply`; the Antigravity approve-plan refusal prints the exact argv | `lib/onboarding-continuity-c34-7.mjs:829-869`, `hooks/antigravity-pretool-guard.mjs:456-457` |
| F6 | the Antigravity branch-worktree briefing no longer prints two contradicting commit lines | `lib/dispatch-briefing-build.mjs:428-431,561` |

PO answers (tiles, 2026-11-25):

- F24 yes: new hard guard rule GG-23 (GG-22 is the existing backlog status-flip rule; ids are append-only) refuses `git add -A`, `--all`, `-u`, `.` and bare globs, repair `git add -- <path>` (`hooks/git-dangerous-policy.mjs`, `guardrails/git.md`).
- F23 yes: a product edit with no active feature is refused, repair names the mini start; successor ADR to ADR-0113.
- F25 no change: scratch scripts stay documented as tool-level only.
- F28 yes: the close also writes one `backlog/items/*.md` per open minor finding, beside the handover section.
- F33 yes: one non-blocking status line after every Goldfish return and Critic round (not a checkpoint).
- F9 and F10 yes: Critic template gains "plain reads use Read/Grep/Glob", and on any round valid Dispatch trailers plus an orchestrator-attested record grade `consistent` with the attestation disclosed (pinned preimage re-pinned in the held chain).
- F14 keep (C32): four proof-wait windows, then one line and the PO reports back.
- F34 keep: vertical slice first stays a warning (PO 2026-11-10).

By decision or host, no change: F5 (ADR-0110, WSL child-stdio-error), F7, F16 (Codex tool approval),
F19 (ADR-0090), F20 (recorded; reason text optional), F21 (ADR-0100 D5), F29, F30 (ADR-0047), F32
(ADR-0105). Unsettled without the run text: F3, F11, F26b.

## Critic delta rounds and the toil sweep (2026-11-25, late)

The PO restated the operating model for all three runners: one full Critic on the content at the
end, then delta rounds only over the areas actually corrected. Read-only recon found why the
Claude run paid two full split rounds: split round 1 never finalized (unusable child returns),
the packet was released and the course superseded with no registered lineage, so admission
numbered the next round as round 1. PO tiles:

- A split round with partly usable returns counts as round 1: usable findings become lineage, the
  unreviewed entries are listed and get a reviewer in the delta round; a full restart needs
  `--confirm-full-round`. Slice CD1, together with reviewer count following the diff (one Critic
  when the delta lies inside the prior finding set) and the repairable classing of a child that
  failed only on missing authorship projections.
- Slice CD3: the Critic preflight refuses before any child starts when a Goldfish commit in range
  has no authorship record, and checks that every named evidence path exists.
- Design readiness ends after a pass unless the PRD, Spec or a bound companion changed since the
  pass receipt; the round cap of 3 stays the ceiling. Slice DR, together with one receipt-commit
  call per readiness round.

A second sweep read all three reports beyond their official finding lists. The consolidated items
T1-T30 live in the build ledger; the ones going into this candidate are: per-bucket token measure
(admin, content, product) as the acceptance number for WP-10, one-call register-and-commit and
evidence bundling, Codex allow rules for read-only Pipeline scripts, an early native Critic route
probe, a register-candidate precheck and a host capability probe before Verify, Verify reuse for a
tree-identical follow-up commit, `fork_turns: none` on the Codex Goldfish spawn, the Codex resume
barrier report, a pending-decisions line in proof-wait, a slice-size default turn budget, declared
generated paths, an admitted-grammar block for Goldfish briefings, two readiness-reviewer
questions (original-request coverage, spec self-contradiction), superseded Critic reports in the
audit bundle, security verdict wording, a placeholder lint before readiness, and several refusal
texts that must name their repair. PO tiles on the sweep:

- Early native Critic route probe; when the fallback is needed, its acknowledgement is folded into
  the design signature and asked again only if the route changes.
- A delivery briefed test-first without RED proof is listed at the close and named by the Critic
  rubric; no new gate.
- Generated output is declared per package: it does not count as a dirty baseline and one
  build-last step regenerates it; the Elephant builds no product output.
- A stage-0 commit without a committed test stays allowed and is listed at the close (warning).

## Deliberately not planned

- An advisory on long module dependency chains at design time (S2 change D).
- Any cache of Windows access-control observations across processes (S10).
- Dependency-ready scheduling instead of wave barriers (about 2 minutes in one run).

Close and push were measured in two runs (about 29 + 5 minutes of agent time in one, about
5.5 + 4.5 in another, plus proof-wait); the per-bucket ledger measure above covers their
breakdown.

## Not established — the open questions in one place

| Question | Settled by |
|---|---|
| Did the measured Antigravity build carry the watchdog hint, and did the correction dispatch use the verb that prints it? | The run's installed version and transcript; does not change the plan |
| Can the Antigravity Stop event hold a turn? | WP-4 step 0 |
| Does Codex start context reach the child, and how large may it be? | WP-6 step 0 |
| Where does the configured-route check run relative to the spawn? | WP-6 step 0 |
| Can the Antigravity invoke hook replace the prompt, and what does the admission compare today? | WP-12 step 0 |
| Which paths were extra or missing in the seven path mismatches? | WP-5 step 0 (recorded stop detail) |
| Does another step already check provenance completeness before a Critic? | WP-8 step 0 |
| How does an unusable child verdict become the "missing child" refusal in the merge script? | WP-7 step 0 |
| Does the one-command probe collect more package defects than the validator, and where are the path-form and acceptance-row checks? | WP-3 step 0 |
| Which refusal code fired for the three unbound Codex spawns? | The run's rollout; does not change the plan |
| Why did receipt reuse not shorten the second Verify? | WP-9 step 0 (resume plan of the second run) |
| Is the registry lock the cause of the serialized briefing builds on Windows? | WP-11, or a timing of one wave build in WP-10 |
| Split of the 90 to 102 s Windows launch across phases | WP-11 |
