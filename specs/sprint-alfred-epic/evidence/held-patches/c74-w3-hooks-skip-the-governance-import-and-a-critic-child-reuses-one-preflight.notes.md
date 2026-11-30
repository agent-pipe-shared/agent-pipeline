# C74 W3 — a light hook call stops paying for the onboarding import graph (and the Critic-child preflight item)

Applies AFTER the held patch c73b-int head 169f326e5 (candidate 73b): this patch is the delta `169f326e5..HEAD` of the slice clone and edits files that patch also edits. It therefore does not apply to the real checkout before that one (`apply --check` against the c73b-int clone: exit 0).
Criterion binding: AC-264 is the closest existing accepted criterion; the PRD and the Spec are unchanged.

## What it does

- `lib/governance-scope.mjs`: the two imports of `codex-onboarding-runtime.mjs` and `onboarding-continuity.mjs` (about 245 ms of the module's ~245 ms import graph, measured by importing each alone) are loaded at first use, synchronously through `createRequire` (the pattern of `lib/guard-devplan-policy.mjs`). Only `enrollmentHistory` reads them (an enrollment decision, never a scope observation), and every caller of that is synchronous, so no API changes. Import placement only; validation and error handling are untouched.
- `hooks/pretool-dispatch-latency.test.mjs`: new case LAT-4 (module-resolve trace, the LAT-1 pattern): a SendMessage or WebFetch call still resolves `governance-scope.mjs` but neither `onboarding-continuity.mjs` nor `codex-onboarding-runtime.mjs`. RED before the change, GREEN after.

## Measured (PIPELINE_HOOK_LATENCY_FILE self-report and wall time, LAT-3, 5 runs per class, median)

| tool | before (wall) | after (wall) |
|---|---|---|
| SendMessage | 325 ms | 83 ms |
| WebFetch | 357 ms | 84 ms |
| Read | 464 ms | 389 ms |
| Bash | 433 ms | 393 ms |
| Edit | 873 ms | 822 ms |

## Not changed / not proven

- Tools whose table row has `lifecycle-ready` (Read, Grep, Glob, Bash, Edit, Write ...) or `slicing` still resolve `onboarding-continuity.mjs`: `lib/guard/denial-telemetry.mjs:8` imports `readOnboardingIntakeCheckpoint` statically, though it is only used at line 237 on a denial path. Making that import lazy is outside this slice's write scope (follow-up).
- The latency line was not added to the Codex or Antigravity hook entries: neither goes through `pretool-dispatch.mjs` (only the Claude `hooks.json` registers it); the dispatcher already writes the line for `--runner codex` (LAT-2). `antigravity-pretool-guard.mjs` belongs to another slice.
- The Critic-child preflight reuse (C62/C29/C50) is not part of this patch (see the report).
