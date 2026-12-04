# Hook cost on Windows: shorter heavy phases, one hook process per tool call, and a bounded verdict receipt

> Agent-Pipeline · Sprint Alfred · as of 2026-11-29

> **Accepted as ADR-0127 on 2026-11-29.** Numbered in the act of acceptance per
> [ADR-0069](0069-adr-numbers-are-allocated-at-acceptance.md) Decision 2. Decided by the PO in a
> tile on 2026-11-29 after the hook measurement of the Claude Code Windows greenfield run
> (`specs/sprint-alfred-epic/plans/c71/claude-windows-time-measurement-2026-11-29.md`).

**Status:** accepted (2026-11-29)

**Relates to:** `docs/adr/draft-windows-host-acl-boundary.md` (which ACL facts are authority),
ADR-0013 (the guard union), ADR-0058 (guard maintenance window and kernel closure).

## Context

On Windows the family-app run lost hours in the enforcement layer:

| Hook | Measured in the run | Median | Max |
|---|---|---|---|
| `guard-dispatch.mjs` before an Agent call | 45 calls | 38 s | 124 s |
| `native-goldfish-host.mjs` at SubagentStop (host commit) | 42 | 28 s | 171 s |
| `native-goldfish-host.mjs` after an Agent call | 27 | 11.6 s | 26 s |
| An Edit or Write in a Goldfish | about 220 | 10 to 28 s | |

A hook bench on an enrolled Windows test project shows the following. Node starts in 24 ms. Each of the
nine Edit/Write hooks spends 0.4 to 1.2 s loading its module graph (5.5 s summed). One native DACL
observation per Edit costs about 0.35 s (a PowerShell start is 156 ms, `Get-Acl` 230 ms). An NTFS
ACL grant and an ACL removal both move the file's ctime, while the file id and mtime stay.

## Decision

1. **Heavy phases first.** `guard-dispatch.mjs` and the SubagentStop host commit already report
   their phases through the opt-in authority trace (`PIPELINE_AUTHORITY_TRACE=1`). They are
   measured on Windows, and the slowest phases are cut. The same checks remain; the work is
   avoided (a repeated read, a repeated git call, a spawn that can be a direct read).
2. **One hook process per tool call.** For each PreToolUse matcher, `hooks/hooks.json` starts one
   dispatcher process that runs the guards of today in their order. Each guard keeps its own
   verdict, code and message; the first refusal ends the chain, as the host's union does today.
   Within one call the guards share a read cache (file stats, git reads). The dispatcher never
   changes a rule, and each guard stays callable on its own for its tests and for the runners
   that keep separate hooks.
3. **A bounded verdict receipt.** A positive observation of a stable fact may be recorded once and
   reused across hook processes for at most 4 hours. The facts covered are a native DACL/owner
   observation, the governance scope and the plugin attestation. The receipt binds each object
   to its path, file id and ctime (and, for a file's content, its size and mtime). Any change to
   one of them invalidates the entry at once, so an ACL change is seen without waiting for the
   expiry. The receipt lives in the Pipeline's private tree (`.git/agent-pipeline/`), which no
   agent tool may write. A guard that judges a path for a security decision (`fresh: true` today)
   may use the receipt only when the identity matches. A miss, an expired entry or an unreadable
   receipt falls back to the native observation (fail-closed to today's behaviour). A refusal is
   never recorded.

## Consequences

The rules stay exactly as they are; only how often the same fact is observed and how many
processes start changes. Claude Code, Codex and Antigravity keep the same guard code. The
dispatcher, the receipt and each cut phase need their own tests, and the receipt is a new
protected private file in the kernel closure (ADR-0058).

## Addendum 2026-11-29: PO decisions on the build design

Decided by the PO in a tile on 2026-11-29 on the build design
`specs/sprint-alfred-epic/plans/c71/designs/design-adr-0127-d2-d3-dispatcher-and-verdict-receipt.md`
(its section 0, decisions D1 to D3, plus the runner scope).

1. **All three runners.** Decision 2 covers Codex and Antigravity too. Their adapters
   (`hooks/codex-pretool-guard.mjs`, the Antigravity pretool core) already run as one process per
   tool call, but start one child process per guard. They call the same in-process guard
   evaluators as the Claude dispatcher instead. Each guard keeps its direct-invocation entry
   point for its tests.
2. **Stop at the first refusal.** The dispatcher runs a tool's guards in today's order. The first
   refusal ends the chain. Only the observers run for every call regardless: the dispatch-budget
   guard, which counts every tool call, and the worktree-isolation guard. A guard after the first
   refuser does not run on that call, so its own refusal-path writes (ledger events, override
   requests, audit lines) are not made for that call. This is accepted. The verdict itself is
   unchanged: a call any guard would refuse is still refused.
3. **The receipt is plain JSON, protected against the agent.** No MAC key. The receipt files live
   in the Pipeline's private tree (`.git/agent-pipeline/`). The guards already refuse an agent's
   Edit/Write there without an override, and refuse a shell script that names that tree. The
   protection is required to hold against the agent, not against the human. The identity binding
   (path, file id, ctime; for content, size and mtime) and every fail-closed fallback of
   Decision 3 are unchanged. The receipt path is added to the protected set and to the kernel
   closure, and a test proves that an agent write to it is refused.
4. **The agent sees only the refusal.** On a refused call, only the refusing guard's stderr goes
   to the agent. Warnings (exit 1) of guards that ran before it go to the opt-in authority trace.
   On an admitted call, warnings are emitted as today.

## Addendum 2026-12-02: onboarding readiness as a receipt fact (C75 tile T-LAT)

Decided by the PO in tile T-LAT on 2026-12-01 (`specs/sprint-alfred-epic/plans/c75/intake.md`,
register entry in `docs/state.md`). Context: C74 W6 measured that lazy imports gain nothing on the
Read and Bash hooks; the remaining per-call cost of a non-diagnostic Bash call is the full
`inspectProjectOnboardingV3` that the lifecycle gate runs through `requireProjectOnboardingReady`
(intent `session`) on every call. Read, Grep and Glob never reach that inspect.

1. **A fourth fact.** Decision 3's closed fact table gains `onboarding-readiness`: the `ready`
   result of the session-intent inspect for one root and one runner. Only a `ready` result whose
   shape the ready gate accepts is recorded; any other status, an invalid shape or an inspect that
   throws is never recorded, exactly as a refusal is never recorded today.
2. **What it binds.** The entry binds the plugin version, the root, the git common directory, the
   runner, HEAD, and every file the inspect reads for its verdict, each by the identity of
   Decision 3 (path, file id, ctime, and for content size and mtime): the onboarding source
   (`pipeline.user.yaml`), the calibration file, the pipeline state file, the configured handover
   file, the project authority files, the private onboarding history and checkpoints, and the
   onboarding consent marker (bound as present or absent). A file the inspect reads that is absent
   is bound as absent. Any mismatch, an unreadable or expired entry falls back to the full inspect.
3. **A short lifetime.** An `onboarding-readiness` entry lives at most 15 minutes, not 4 hours
   (PO tile 2026-12-02 "T-LAT receipt lifetime: 15 minutes"; this addendum first said 5).
   Inputs the identity binding cannot see (git configuration, a runner's App-Server or permission
   readback, a host-init receipt outside the bound set) are covered only by this lifetime.
4. **The accepted change in what the gate refuses.** Within that lifetime the gate may admit a call
   that a fresh inspect would refuse, when the change lies in an input the binding does not cover.
   The PO accepted this bounded window for the latency gain. Every other check the gate runs after
   readiness (the architecture adoption and fitness verdicts, the grammar, every other guard) runs
   on every call as today; only the inspect is skipped.
5. **No side effect is lost.** The session-intent inspect clears the onboarding consent marker on a
   `ready` result. The marker is a bound input, so a present marker never matches an entry and the
   full inspect runs and clears it.
6. **Measured before it lands.** The gain is measured with `scripts/hook-bench.mjs` on Linux and on
   Windows before and after the change; the receipt for this fact lands only with a measured gain.
   Tests prove: each bound input change forces the full inspect; an expired, unreadable or foreign
   entry forces it; a refusal is never recorded; an agent write to the receipt is refused
   (addendum item 3 above).
