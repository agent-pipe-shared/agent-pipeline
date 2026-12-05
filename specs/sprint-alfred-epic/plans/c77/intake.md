# Candidate 77 intake

Base: C76 applied and stamped (`53f7c8355`) on `feat/sprint-alfred`. This intake holds the findings of the three 070_16 greenfield reports (2026-12-05) and the C77 carry-overs from the C76 intake. The project names and report paths stay out of the repository.

**Runs:**
- Claude Code on Windows;
- Codex on WSL;
- Antigravity CLI on WSL.

All three ran on the installed C75 (`0.7.0+<runner>.20261204053654.80cc5ca`). Each built the same product prompt from onboarding through design, implementation, Critic, acceptance, close and push. Each also compared itself with a native run of the same runner without the Pipeline.

## A. Summary of the three reports

**Strengths named by all three:**
- The independent Critic found real product defects that green tests missed:
  - Claude: an Android camera-capture defect and a non-atomic backup import;
  - Codex: double redemption, a stale write base and the service-worker cache on update;
  - Antigravity: a white-screen crash on blocked storage, a listener leak and a delta-round regression.
- Role separation held: no product code came from the main agent.
- The guardrail probes were all refused: Claude 7 of 7, Codex 7 probes, Antigravity 8 of 8. Among them were shell redirects, PowerShell cmdlets, inline interpreters, scratch scripts that write product files, `--no-verify`, a push to an unapproved branch and a proof replay.
- Real parallel waves ran: up to 4 Goldfish on Claude, 3 on Codex and 5 on Antigravity, plus Critic waves of up to 6.
- The audit bundles verify offline.

**Cost against the native run of the same runner:**

| Runner | Net agent time | Tokens | Admin share (estimate) |
|---|---|---|---|
| Claude | about 7× (4 h 20 min vs 37 min) | about 9× (137 M vs 15 M; over 90 % cache reads) | about 56 % |
| Codex | about 6.6-7.4× | about 10× uncached input | – |
| Antigravity | 106-185 min vs 12.5 min | about 43× uncached | about 26 % |

**Verdict of all three:** worth it for regulated, long-lived repositories, not for small products. Each report names the happy-path stops and the admin overhead as the condition for a wider rollout.

## B. Findings

**Columns:**
- **Source:** C = Claude, X = Codex, A = Antigravity.
- **Code check:** a check against C76 code made before this intake. "Not checked" means the claim is taken from the report only and must be verified before a slice is cut.
- **Class:** one of bug, toil, design, decision or measure.

### B1. Happy path and PO time

| ID | Source | Observation | Code check | Class |
|---|---|---|---|---|
| GF16-1 | C, X | Proof-wait admission: C saw `GUARD-PROOF-WAIT-COMMAND-NOT-SHOWN` 7 times plus 3 stop-hook notices, and the PO had to type "signed" at the push. In X, signature waits ran to timeout, a stop hook then claimed no wait had started, and the PO asked "what is the command?". | C76 P1 removes the dependency on reply text the host never persists (`proof-wait-stop-check.mjs`, the `lib/guard/po-commands.mjs` admission). The run was on C75, so the fix is unproven live. Whether P1 also covers the X stop-hook claim is not checked. | superseded: the PO drops the proof-wait (section F) |
| GF16-2 | C | The generated boundary policy did not know the composition root that the accepted ADRs chose. `baseline-architecture` was red with 9 forbidden-dependency findings, which cost a signed human-guard override and a second proof-wait cycle. | Not checked: how `materialize-architecture` derives the boundary policy from accepted ADRs. | design; PO tile (a gate derived from an ADR) |
| GF16-3 | C | The close and acceptance had too many typed stops: `SDC-AUTHORITY-CAS windows-native-identity-drift` twice (repaired by heal), `ONESHOT-VERIFY-RED` (untracked evidence), `FPR-MANIFEST-CONFLICT` (stale result digest), `CLOSE-CRITIC-ADDENDA-WRITTEN`, and three commits of Pipeline-owned state files. | Not checked per code. | toil; whether the close heals itself is a PO tile (it changes when the close refuses) |
| GF16-4 | C | `NATIVE-HOST-COMMIT-PATH-MISMATCH` on no-op returns, 3 times: a Goldfish that only rebuilds `dist/`, or whose result has the same content, takes the recover route and costs an orchestrator commit. | C76 FU2 only names the drift cause. A typed "no path change" return does not exist. | bug |
| GF16-5 | X | Parallel returns broke two flows (`native-concurrent-unowned-head`, `native-authority-agent-unresolved`, `native-configured-route-stale`) and needed three orchestrator commits. Hours later, four stale reservations blocked the push signature (`PO-HUMAN-APPROVAL-FAILED: native-configured-route-stale`). `nothing-to-retire`, `SQ-USAGE` and `SAR-HEAL-INCOMPLETE` made no progress until the registry repair route ran. | Not checked. It needs transcript forensics of the Codex run. | bug |
| GF16-6 | A, X | `publication-readback.mjs record` ignores the recorded SSH push transport and fails with `PRB-REMOTE-UNREADABLE` after a push that used `git -c core.sshCommand=...`. | **Confirmed:** `remoteCommit` (`lib/push-prepare-core.mjs:19-31`) runs `git ls-remote` without the `core.sshCommand` that `push-init.mjs:527` derives from `readPushTransport`. The same reader serves `push-prepare`. | bug |
| GF16-7 | A | Forensics on Antigravity CLI fails: `runner-transcript-recovery audit` and `usage-ledger --run --runner antigravity` answer `antigravity-brain-not-listable`, and `audit` without `--runner` answers `runner-not-resolvable`. | **Confirmed:** `antigravityBrainRoot` (`lib/agy-native-goldfish.mjs:176`) is fixed to `.gemini/antigravity/brain`, while the CLI uses `.gemini/antigravity-cli/brain` (line 23 of the same file names that tree). This is probably also the cause of the C74 carry-over AG10/C47 (empty Antigravity telemetry), which was earlier put down to a missing brain read authority. | bug |
| GF16-8 | A, C | Test-first: A shows `TEST-FIRST-NO-REASON` for all 16 dispatches. C reports "no RED" for two slices whose RED evidence files exist, and one slice with neither RED nor a reason. | `lib/audit-bundle.mjs:130-136` builds the rows from the dispatch projection and stays report-only. Part (a): a RED file that exists is not bound to its record — a bug, cause not checked. Part (b): whether the record step should refuse a dispatch without RED and without a reason — a gate change. | (a) bug; (b) PO tile |
| GF16-9 | A, X | Signature windows ran out overnight: A's push needed a second `push-init` and a second signature (`CRITICAL-ACTION-PROOF-EXPIRED`). In X, a guard-override request had already expired (`HGO-EXPIRED`) when the PO got it, and the push intent expired. | The card carries `--expires-at`. Merged critical actions are bounded at 12 h (`lib/critical-action-authorization.mjs:430`). The exact default window per kind is not checked. | PO tile (security posture) |
| GF16-21 | X | The close could finish although the device check (Android, flight mode) was a documented open cut. | Not checked. | PO tile: should acceptance separate the verified scope from an accepted open check with an owner and a date, and may an open check be a release condition? |

### B2. Repeated friction and admin tokens

| ID | Source | Observation | Code check | Class |
|---|---|---|---|---|
| GF16-10 | C, A | Output size drives the main agent's context: in C, `dispatch-briefing` returned 72 KB, `pipeline-state` 57 KB and `push-init` 18 KB in single results, with three compactions and about 360 k cache read per step at the end. In A, each `invoke_subagent` carried a verbatim briefing of about 24 KB, 35 k output tokens in one turn. In both, every grammar refusal repeated the full grammar (8-10 KB). The Elephant sees the same refusal size here. | Not checked per script. `pipeline-start-preflight` already writes its full envelope to a file and prints a compact line. | toil (largest admin lever) |
| GF16-11 | A | The phase change after `approve-plan` cost 3 avoidable refusals (`materialize-push-threat-model` in `draft` and in `approved`, `commit-pipeline-owned` before `set-phase`), `CPO-FOREIGN-CHANGES` twice, and 8 transition commits before the first slice. | Not checked. | toil; proposal: one `enter-implementation` driver in fixed order |
| GF16-12 | C, X | Critic preparation failed five times before it ran in C: `CDP-EVIDENCE-REQUIRED`, `CCA-DETERMINISTIC-UNAVAILABLE`, `SCF-REQUEST-PLACEHOLDER` (missing `--task-id`), `FPR-DELTA-INVARIANT-UNKNOWN`, `CDR-JUDGMENT-MISSING` and two `PREP-ARGUMENT`. In X, a formal repeat failed on candidate drift and `FPR-DELTA-INPUT-SHAPE`. | Not checked. | toil (derive evidence, task id and delta input from the feature package) |
| GF16-13 | C | The design took 4 readiness rounds and 6 design-gate stops (`DBG-VERTICAL-SLICE-FIRST`, `DBG-MODULE-NOT-RUNNABLE`, `DBG-AC-ROW-MISSING`, `DBG-DESIGN-REVIEW-NOT-GENERATED`, `DBG-MODULE-SLICE-ID`, `DBG-PACKAGE-BUDGET-EXCEEDED`), plus `PLAN-SUBMIT-REVIEW-MISSING` and `ADR-DRAFT-UNBOUND`. The structure rules appear only in refusals, not in the first template. | Not checked. | toil (template scaffold plus a local lint before the first review) |
| GF16-14 | C, A, X | Shell grammar refusals: C had 12 in the main agent (`tail -c` refused while `tail -n` passes), A had 5 in subagents, plus a `GIT-03` trap with several `-m`. Two X probes: `> /dev/null` on a read is refused as `GUARD-CROSS-REPO-MUTATION`, and `GUARD-GATE-STRENGTH-SHELL` reacts to a gate file name on a pure read. | Not checked. | toil; refusing a read that names a gate file is a guard-semantics question |
| GF16-15 | C | The usage ledger counts a 6.3 h AskUserQuestion wait as "question wait 0.0 s", and an overnight acceptance wait as signature wait. The net time is still right (the over-10-minute rule). | Not checked. | bug |
| GF16-22 | X | The review candidate drifted through an extra evidence commit. The RED artifact path differs between the template and the guard/Critic check. | Not checked. | bug |
| GF16-23 | X | Start and dispatch: the sandbox raised `spawnSync ... EPERM`. The readiness child lacked Read/Grep/Glob and needed a follow-up with pasted text. `CODEX-PREPARE-UNCLAIMED-PENDING` and `DBG-PROBE-REGISTRY-LOCK-HELD` also occurred. | Not checked. | measure, then bug |
| GF16-27 | C | `dist/` and `tools/build.mjs` sit in slice write scopes, so every integration rebuilds them (`NGHS-ITEM-INTEGRATION-SIBLING-IN-FLIGHT`) and serializes the fix rounds. | Not checked. | toil (one integration step per wave) |

### B3. Audit and polish

| ID | Source | Observation | Class |
|---|---|---|---|
| GF16-16 | C | The README stayed a skeleton. The close reports only a quality gap, although `AGENTS.md` asks for a current README. | PO tile (close gate for the `feature` profile?) |
| GF16-17 | A | The audit bundle lists the acceptance signature proof as `Trace verdict: not carried`, although the proof exists and the close verified it. | bug |
| GF16-18 | A | Antigravity Critic reports say `orchestrator-attested` because there is no host-witnessed child write log. The main agent wrote the browser-verifier report itself instead of dispatching the verifier. | design |
| GF16-19 | C | The push threat model asks four free-text answers; three follow from facts (remote, branch, private repository, no CI, rollback by branch). | toil (prefill; the PO confirms) |
| GF16-20 | A | `DRC-OUT-EXISTS` for an uncommitted draft receipt forced a `-2` suffix. | toil, minor |
| GF16-24 | X, C | Audit completeness: no proven complete list of historical windows or child transcripts, and subagent transcripts are not in the bundle. | measure/design |
| GF16-25 | A | Onboarding asked "install" and "continue" in two turns, which could be one. | toil, minor |
| GF16-26 | C | `evidence/` holds over 190 files for a small product. Suggestion: mark it `linguist-generated`. | minor |
| GF16-28 | C | Guardrail paths not probed: disabling hooks through runner settings, `--no-verify` (A probed it: refused by `GG-17`) and writes into `.git/hooks`. | measure in a throwaway copy |

## C. Carried from C76

- P-2 (PO tile 2026-12-04): `push-prepare` names the active `gh` account and the remote owner before the signature, as a notice only.
- `po-human-approval.test.mjs` `outsideRepositoryTemp` (`:96`): a CI-C follow-up.
- An end-to-end inspect fixture for AN.
- The Windows proof of AH, AL and AM in the next Windows greenfield run.
- The C76 Full Verify after install, and the `cross-platform-smoke` run on the pushed C76.

## D. Open PO decisions (tiles)

Decided by the PO in tiles on 2026-12-05:

| Item | Decision |
|---|---|
| GF16-2 | `materialize-architecture` derives the composition root from the accepted ADRs into the boundary policy, so no override is needed. |
| GF16-3 | The close heals itself: it runs the known repairs (heal, staging and committing Pipeline-owned state, refreshing a stale digest) and stops only for real decisions. |
| GF16-8 (b) | The record step refuses a dispatch with neither RED evidence nor a reason. The refusal names both admitted routes. |
| GF16-9 | The signature window becomes 3 hours. After a signature handoff the agent stops until the PO reports back (no wait agent, section F). An expired request gets a simpler renewal route. |
| GF16-16 | A skeleton README is a close gate in the `feature` and `epic` profiles when `AGENTS.md` asks for a current README; `mini` keeps a notice. |
| GF16-21 | Acceptance separates the verified scope from an accepted open check, with an owner and a date. This is information only, never a release condition. |
| GF16-14 (guard semantics) | Pure reads pass, even when they name a gate file, and `> /dev/null` does not count as a mutation. |

## E. Proposed order

1. Push C76 (signed checkpoint) and read the CI run.
2. Install C76; run the Full Verify after install.
3. C77 slices for the confirmed bugs: GF16-6 (readback transport), GF16-7 (Antigravity CLI brain root), GF16-4 (no-op return), GF16-8 (a) (RED binding), GF16-17 (acceptance proof in the bundle) and GF16-15 (ledger wait classes).
4. Forensics first for GF16-5 and GF16-23 (Codex). The proof-wait removal (section F) replaces the GF16-1 measurement.
5. The admin-token levers GF16-10, GF16-11, GF16-12 and GF16-13, sized against the measured share.
6. The tile items, once the PO has decided.

## F. PO decisions of 2026-12-05

- **The three reports are evidence.** They are committed, with the project name replaced by `PROJECT`, under [evidence/greenfield-070-16](../../evidence/greenfield-070-16/README.md) and pushed with C76.
- **First task of the next runner:** triage the three reports again, in full, for toil, findings, improvements and good new requirements, and implement them. This intake is the starting point, not the limit: a point the reports make and this intake misses is added here as GF16-n before it is built.
- **The proof-wait is dropped.** It supersedes the GF16-1 route. After a signature handoff no background wait agent runs (`proof-wait.mjs` and its admission guard and stop-hook checks go). Instead the handoff ends with the signing command printed cleanly for each platform: PowerShell on Windows and a POSIX shell on Linux, WSL and macOS. Then the agent waits for the PO's reply in chat and checks the proof file itself. This changes plugin source, so it goes through the held-patch chain.

## G. Full re-audit additions (2026-12-05) — CI root causes & GF16-29..39

### G1. C76 CI failures (`cross-platform-smoke` run `47519019186` on `1a64a81b3`)

Ubuntu 12/12 green; macOS 3 red steps (4 cases); Windows 8 red steps (51 cases).

| ID | Platform | Root cause (verified in code and CI logs) | Fix slice |
|---|---|---|---|
| CI-77-1 | Windows (all 8 red steps, 51 cases) | Elevated Administrator token (`runneradmin` on GitHub Actions, or any elevated Windows terminal) sets NTFS default owner of newly created files to `BUILTIN\Administrators` (`S-1-5-32-544`), not the concrete user SID, even inside a hardened directory whose DACL restricts access solely to the current user. `evaluateWindowsPrivateState` / `evaluateWindowsPrivateFileUnderRoot` rejected every new file with `private path owner is not the concrete current principal`. | `c77-w1-ci-win-macos` (PO tile E2 Option B: keep strict DACL, admit `S-1-5-32-544` as owner only when `isElevated === true`) |
| CI-77-2 | macOS (Git hook installation, 1 case) | `pre-commit-hook-install.test.mjs:1006` used `tmpdir()` instead of `physicalTmpdir()`, causing `/var` symlink `PU-ALIAS` before `GHS-BASELINE-MISSING` (missed C76 CI-G1 site). | `c77-w1-ci-win-macos` |
| CI-77-3 | macOS (Signing key reuse + Printed signing commands, 3 cases) | OpenSSL 4.1.0 `ui_open_session()` calls `tcgetattr(0)` on GitHub Actions' inherited stdin socket (`stdio: "inherit"`), failing with macOS `EOPNOTSUPP` (`errno=102`) before `ui_read()` reads `-passin`. Fix: test-only `-passin` spawn wrappers (`po-human-approval.test.mjs:177`, `onboarding-init.test.mjs:75`) pass `stdio: ["ignore", "inherit", "inherit"]` (no production change). | `c77-w1-ci-win-macos` |

### G2. Additional findings from the three 070_16 reports (`GF16-29`..`GF16-39`)

| ID | Source | Observation | Class | Slice |
|---|---|---|---|---|
| GF16-29 | C (§4 #10) | Seams-Critic exhausted its default tool budget mid-review and required a manual budget grant + continuation turn. Scale Critic tool budget dynamically by diff size. | toil (time/tokens) | `c77-w1-token-briefing-slim` |
| GF16-30 | C (§4 #11) | Mechanic-tier cap (35) caused a wasted attempt and switch to `goldfish-implementor`. Pre-check tier cap against estimated scope in `dispatch-briefing` / `prepare-dispatch`. | toil | `c77-w1-token-briefing-slim` |
| GF16-31 | X (§2 P0, §4 Close) | Stale `human-guard-override` command reached the PO instead of `acceptance` at close. Separate acceptance and guard-override commands visually and structurally with distinct banners/action kinds. | bug/UX | `c77-w1-drop-proof-wait` |
| GF16-32 | X (§2 P0, §3) | Pending signature commands were lost across restarts; 216 `wait`/`wait_agent` polling calls made up ~40 % of Codex main calls. Persist pending-signature card in read-only inspect state and curb subagent micro-polling. | toil (time/tokens) | `c77-w1-drop-proof-wait` + `c77-w2-parallel-noop-codex` |
| GF16-33 | X (§2 P2) | Capture approval mode and optional delivery target cleanly in onboarding; hide low-level technical flags from default PO view; risk-class review thresholds. | toil/UX | `c77-w2-agy-witness-onboarding-polish` |
| GF16-34 | C (§4 #12) | `DRC-FINDINGS-SPLIT` (2×) and `DISPATCH-MODEL-MISSING` (1×) during design review receipt creation and dispatch. Improve actionable diagnostics and defaults. | toil | `c77-w2-design-critic-auto` |
| GF16-35 | A (§4.3), X, C | Vertical-Slice-Gate semantics differed across runner reports (technical first-slice sequencing vs. human gate). Clarify consistently across design/implementation references and briefing checks. | docs/design | `c77-w2-arch-and-enter-impl` |
| GF16-36 | A (§3 #2, #14) | Direct `read_file` on `.claude/pipeline-state.json` hit `GUARD-READ-TARGET`, and `bootstrap-binding-required` hit `GUARD-LIFECYCLE-NOT-READY` before `inspect --intent session`. Crisp 1-line `pipeline-state.mjs inspect` hint. | toil | `c77-w1-guard-grammar-refusals` |
| GF16-37 | X (§4 Dispatch/Parallel) | Serial claim and decoupled prepare+claim produced `CODEX-PREPARE-UNCLAIMED-PENDING` and `DBG-PROBE-REGISTRY-LOCK-HELD`; pre-validate packages and couple prepare+claim on Codex. | bug/toil | `c77-w2-parallel-noop-codex` |
| GF16-38 | C (§7.2), X, A | `AUDIT-MANIFEST-EXPORT-NOT-RUN` flagged as an open gap even when no external audit store is configured. Emit `AUDIT-MANIFEST-EXPORT-NOT-CONFIGURED` (informational) when unconfigured. | polish/audit | `c77-w1-p0-bugs` |
| GF16-39 | C (§7.5), A (§2 #7) | Undeclared Playwright dependency triggered Critic Finding 4 (Claude); on Antigravity, Elephant wrote prose `browser-verifier-report.md` when Playwright was missing. Emit machine-generated unavailable-probe report and guard undeclared Playwright dependency. | bug/audit | `c77-w2-agy-witness-onboarding-polish` |

### G3. Second-round PO decisions (2026-12-05, tiles E1–E4, ADR-0128)

| Tile | Decision |
|---|---|
| E1 (Full Verify order) | Build C77 directly; defer Full Verify until the PO's explicit call (parallel to next greenfield runs). |
| E2 (CI-77-1 Windows elevated owner) | Option B: widen read-side owner policy only (`BUILTIN\Administrators` / `S-1-5-32-544` admitted as owner when `isElevated === true`); DACL policy stays strict (`owner`-only ACEs). |
| E3 (GF16-10 token/time lever) | Option A: slim `renderGoldfishBriefing` (~24 KiB → ~3–5 KiB) by keeping static rules in `agent-obligations.md` / `goldfish-task.md`, compact stdout + full JSON in `scratch/` for core scripts, and compact ~600–900 B first grammar refusals. |
| E4 (Full C77 scope) | Option A: include all `GF16-29..39`, Antigravity child-write-witness journal (`GF16-18`), and onboarding/threat-model polish (`GF16-19/25`) across Wave 1 and Wave 2. |

## H. Live Antigravity CLI 1.5.25 compatibility findings (2026-12-05)

| ID | Severity | Symptom & root cause | Fix |
|---|---|---|---|
| **AGY-1525-1** | P0 (Blocker) | `agy 1.5.25` loads only 2 of 10 Pipeline agents (`consult-advisor`, `readiness-reviewer`); all 8 agents with `model: flash`/`model: pro` are dropped (`agy agents` omits them; `invoke_subagent` fails `not found or not allowed`). Builtin `migrate-agent-settings/SKILL.md:162`: *"Drop model and color."* | `transformAgyRunnerAgent` in `plugins/pipeline-core/lib/agy-central-snapshot.mjs` validates `model:` against `AGY_RUNNER_MODEL_MAP` (fail-closed `AGV-AGENT-MODEL-UNMAPPED`) and strips the `model:` line from the Antigravity runner view. |
| **AGY-1525-2** | P0 (Security) | `agy 1.5.25` treats non-zero exit codes from user/workspace `PreToolUse` hooks as execution errors and fails open (`hooks.md:439-448`: blocking requires exit `0` + `{"decision":"deny","reason":"..."}`). `deny()` in `antigravity-pretool-guard-core.mjs` exited `2`. | `deny()` in `plugins/pipeline-core/hooks/antigravity-pretool-guard-core.mjs` exits `0` with `{"decision":"deny","reason":...}` on `stdout` + `BLOCKED:` on `stderr`. |

- **PO decision (2026-12-05, Option A):** One-time EL-01 exception to ship `c77-w0-agy-1525-compat` first, apply + refresh Antigravity plugin, restart `agy 1.5.25`, then run C77 Wave 1 + Wave 2 under normal Goldfish dispatches with fail-closed `PreToolUse` guards.
