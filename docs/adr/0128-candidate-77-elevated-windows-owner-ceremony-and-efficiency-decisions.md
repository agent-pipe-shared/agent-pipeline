# Candidate 77 platform, ceremony, gate and efficiency decisions

> Agent-Pipeline · Sprint Alfred · as of 2026-12-05

> **Accepted as ADR-0128 on 2026-12-05.** Numbered in the act of acceptance per
> [ADR-0069](0069-adr-numbers-are-allocated-at-acceptance.md) Decision 2. Decided by the PO in
> tiles on 2026-12-05 after the three 070_16 greenfield reports (`specs/sprint-alfred-epic/evidence/greenfield-070-16/`)
> and the C76 `cross-platform-smoke` CI run (`47519019186`).

**Status:** accepted (2026-12-05)

**Relates to:** `docs/adr/draft-windows-host-acl-boundary.md`, ADR-0056 (push approval mode),
ADR-0099 (Antigravity branch landing), ADR-0119 (no-active-feature write boundary),
ADR-0126 (vertical slice first), ADR-0127 (Windows hook cost and verdict receipt).

## Context

Three live greenfield runs on C75 (`0.7.0+<runner>.20261204053654.80cc5ca`) across Claude Code (Windows),
Codex (WSL) and Antigravity CLI (WSL) demonstrated strong product-defect detection and guardrail integrity,
but surfaced:
1. High administrative overhead (~56 % admin token share on Claude from large script stdout and 8–10 KiB
   grammar refusals; ~24–28 KiB verbatim briefings repeated 16× on Antigravity; 8 transition commits after
   `approve-plan`; repeated proof-wait failures and timeouts across Claude, Codex and Antigravity).
2. Cross-platform CI failures on C76 (`cross-platform-smoke` run `47519019186`): all 8 red Windows steps
   (51 cases) failed with `private path owner is not the concrete current principal` because an elevated
   Windows Administrator token assigns `BUILTIN\Administrators` (`S-1-5-32-544`) as default NTFS file owner
   even inside a hardened directory whose DACL restricts access solely to the concrete current principal.
3. Happy-path and audit gaps: `baseline-architecture` rejecting an ADR-chosen composition root, non-self-healing
   close stops, unrecorded RED evidence (`TEST-FIRST-NO-REASON`), skeleton READMEs passing close, missing
   host-witnessed child write logs on Antigravity, and pure reads refused on gate filenames or `> /dev/null`.

## Decision

1. **Windows private-state owner under elevated tokens (CI-77-1, PO tile E2 Option B):**
   `evaluateWindowsPrivateState` and `evaluateWindowsPrivateFileUnderRoot` keep the strict DACL invariant
   (only the concrete current principal may hold an explicit ACE; `BUILTIN\Administrators` is never admitted
   as an ACE). For file/directory **owner** only, `BUILTIN\Administrators` (`S-1-5-32-544`, checked by SID so
   it is locale-independent) is additionally admitted **only when** the native observation proves the current
   process token itself is running elevated (`isElevated === true` and `ownerIsElevatedAdminBuiltin === true`).
   Absent fields fail closed to `owner === current`.
2. **Proof-wait removed; 3-hour signature window (Section F, GF16-9, GF16-31, GF16-32):**
   The background wait-agent flow (`proof-wait.mjs`, its admission guard `GUARD-PROOF-WAIT-COMMAND-NOT-SHOWN` /
   `GUARD-PROOF-WAIT-FOREGROUND`, and active blocking in Stop hooks) is dropped. Every signature handoff ends
   by printing clean, copy-safe platform commands (PowerShell on Windows; POSIX on Linux, WSL and macOS) with
   distinct action identity (separating `acceptance` from `human-guard-override`), records a persistent
   pending-signature card in read-only inspect state, and stops until the PO replies in chat; the agent then
   verifies the proof file directly. Default signature expiry is 3 hours (up from 1 hour), with a simpler
   renewal route for expired requests.
3. **Briefing slimming, compact stdout and compact first refusals (GF16-10, PO tile E3 Option A):**
   Static shell-grammar and generic process prose moves out of `renderGoldfishBriefing` into
   `templates/prompts/agent-obligations.md` and `templates/prompts/goldfish-task.md`, shrinking per-dispatch
   briefings from ~24–28 KiB to ~3–5 KiB across all runners while keeping `DBG-REF-CARRIER` unchanged.
   `dispatch-briefing.mjs`, `pipeline-state.mjs inspect` and `push-init.mjs` emit compact summaries on stdout
   and write full JSON payloads to `scratch/` (with `--full-output` opt-in). First shell-grammar refusals
   emit a compact ~600–900 B diagnostic naming the offending clause and pointing to `agent-obligations.md §1`.
4. **ADR-derived composition root and one-shot `enter-implementation` (GF16-2, GF16-11):**
   `materialize-architecture` derives composition-root allowances from accepted ADRs into
   `architecture/boundary-policy.json` so no human-guard override is needed. A deterministic
   `enter-implementation` driver runs the post-`approve-plan` transition sequence in fixed order.
5. **Self-healing close, README gate and open-check separation (GF16-3, GF16-16, GF16-21):**
   `finish-feature --one-shot` automatically executes known non-decision repairs (identity-drift `heal`,
   `commit-pipeline-owned` for Pipeline-owned state and Critic addenda, stale untracked evidence cleanup,
   manifest-digest reconciliation) and stops only for genuine PO decisions. A skeleton `README.md` is a
   blocking close gate in `feature` and `epic` profiles when `AGENTS.md` requires a current README (`mini`
   keeps a notice). Acceptance separates verified scope from info-only accepted open checks (owner + date;
   never a release condition).
6. **Test-first RED enforcement and unified path (GF16-8, GF16-22):**
   `dispatch-record-write.mjs` auto-binds an existing canonical RED file (`evidence/<slice>-red-evidence.txt`
   with base commit + exit 1) and refuses a record carrying neither RED evidence nor `--no-red-reason`
   (naming both admitted routes). Evidence-only commits are decoupled from product-tree candidate drift.
7. **Guard read semantics (GF16-14):**
   Pure read commands pass even when they name a gate file (`GUARD-GATE-STRENGTH-SHELL`), and redirecting
   output to `/dev/null` (or `NUL` on win32) on a read command is not treated as a cross-repo mutation.
8. **Antigravity child-write-witness journal (GF16-18, PO tile E4 Option A):**
   `antigravity-pretool-guard.mjs` appends an observational write-witness entry under
   `.git/agent-pipeline/agy-child-writes/<childId>.jsonl` for admitted Antigravity child write calls,
   allowing Critic/audit finalizers to upgrade Antigravity records from `orchestrator-attested` to
   host-witnessed when the journal is present and intact.
9. **Antigravity CLI 1.5.25 compatibility (`AGY-1525-1` & `AGY-1525-2`, PO decision 2026-12-05 Option A):**
   - `AGY-1525-1`: Antigravity CLI `1.5.25` silently drops plugin agents whose frontmatter carries `model: flash`
     or `model: pro` (`agy agents` lists only `consult-advisor` and `readiness-reviewer`; builtin
     `migrate-agent-settings/SKILL.md` states *"Drop model and color"*). `transformAgyRunnerAgent` in
     `plugins/pipeline-core/lib/agy-central-snapshot.mjs` continues to validate Claude source `model:` values
     strictly against `AGY_RUNNER_MODEL_MAP` (fail-closed `AGV-AGENT-MODEL-UNMAPPED` / `AGV-AGENT-MODEL-AMBIGUOUS`)
     and omits the `model:` line from the generated Antigravity runner view so all 10 Pipeline role agents load.
     Runtime model selection stays governed by `invoke_subagent` `Model` (`flash` for Goldfishes) and Pro session
     inheritance for `critic`.
   - `AGY-1525-2`: Antigravity CLI `1.5.25` treats non-zero exit codes in user/workspace `PreToolUse` hooks as
     execution errors and fails open (`hooks.md` Error Handling: blocking requires exit `0` with
     `{"decision": "deny", "reason": "..."}` on `stdout`). `deny()` in
     `plugins/pipeline-core/hooks/antigravity-pretool-guard-core.mjs` exits `0` with that JSON deny envelope
     (keeping `BLOCKED:` on `stderr`).
   - PO granted a one-time EL-01 exception to ship `c77-w0-agy-1525-compat` first so `agy 1.5.25` can reload all
     10 agents and fail-closed hooks before Wave 1 and Wave 2 Goldfishes run on `agy 1.5.25`.

## Consequences

- Windows CI and real elevated Windows terminals work without adding per-file PowerShell hardening spawns
  while preserving strict owner-only DACL enforcement.
- Signature ceremonies lose all transcript-flush races and timeout loops; the PO simply signs and replies.
- Administrative token load drops substantially on Antigravity (~80 % smaller briefings) and Claude (compact
  stdout and refusals).
- Every behavioral change ships through the C77 held-patch chain with targeted tests and refreshed case
  completion and capability inventory baselines.

## Rejected alternatives

- **Write-side per-file hardening on elevated Windows (E2 Option A):** keeps `owner === current` strictly,
  but requires modifying every private file writer and test fixture and adds extra native PowerShell spawns
  when elevated.
- **Opening `promptPointer` on Antigravity/Codex (E3 Option B):** would require changing dispatch-guard
  integrity guarantees because Antigravity/Codex hooks cannot mutate `toolInput.Prompt`.
- **Deferring `GF16-18` and `GF16-29..39` to C78 (E4 Options B/C):** would leave known audit and friction
  gaps open in the next greenfield round.
