# c76-ci-c-a — a Windows private-state refusal names its reason, and the macOS signing test passes the passphrase first (CI-G9, CI-G10)

Source: GitHub cross-platform-smoke run 47284411264, groups CI-G9 and CI-G10 of `plans/c76/ci-triage.md`. The criterion binding AC-264 is the closest existing accepted criterion; the PRD and the Spec are unchanged. Both causes are unknown, so this slice makes them measurable and fixes only what the code proves.

## What it adds

- CI-G9 (Windows, 10 cases): the non-`secure` verdict of `assessWindowsPrivatePath` carries a reason that three refusals dropped. Each now appends the status and a bounded reason; no verdict changes.
  - `lib/private-boundary.mjs`: `PB-WINDOWS-ASSURANCE` (directory and file/parent) names `status: reason`; the file variant says whether the file or its parent fired. `assertPrivateRegularFile` gains an optional third argument `{ assess }` (default the real assessment) as the test seam.
  - `lib/git-hook-runtime-snapshot.mjs`: the ACL refusal keeps its code (`GHS-MODE`, `GHS-MANIFEST`, `GHS-CONTENT`) as the first token and appends `windows <status>: <reason>`. `verifyFullGitHookRuntimeSnapshot` gains an optional `assessPaths` seam (default the real batch assessment; an injected one also enables the ACL branch off Windows).
  - `lib/governance-scope.mjs`: new export `describeScopeReadbackFailure(result, expected, verdict)`. `GS-WRITE-READBACK` now reads `observed=<state> expected=<state> diagnostics=<closed GS- codes>` and, when `GS-PRIVATE-MODE` is among them, the last Windows verdict (`windows=<status>: <reason>`) that `privatePath` recorded.
  - The reason is not a pre-existing closed code: it is the verdict's own text. Each message redacts host paths (`<path>`), keeps printable ASCII and cuts at 120 characters, so no host path or principal name can reach a message.
- CI-G10 (macOS, 2 cases): in `scripts/po-human-approval.test.mjs`, `applyKeyLever` now builds `openssl <subcommand> -passin pass:<lever> <other args>` instead of appending `-passin` last. The Linux result is unchanged (stubs read `-passin` by name).
- `.github/workflows/cross-platform-smoke.yml`: the step "Printed signing commands and trust-anchor rotation" is now a two-line block, `openssl version` then the unchanged node command; `if: ${{ !cancelled() }}` kept.

## New cases

- `lib/windows-private-state.test.mjs` (declared count 32 to 35): WPS012 directory refusal names status and reason; WPS013 a host path in a reason never reaches the message; WPS014 file refusal names file or parent and the reason (win32 faked inside the case, restored in `finally`).
- `lib/git-hook-runtime-snapshot.test.mjs` (plain node:test, 8 to 10): manifest verdict gives `GHS-MANIFEST` with the reason; root verdict gives `GHS-MODE`, with host path redacted.
- `lib/governance-scope.test.mjs` (declared count 29 to 30): the readback message carries state, diagnostics, bounded Windows verdict, no path. Needs its case-completion row refreshed.
- `scripts/po-human-approval.test.mjs`: "C76 CI-G10: the key lever puts -passin directly after the openssl subcommand" asserts the argv built.

## Checks (in the slice clone)

- windows-private-state 35 tests, 30 pass, 5 skipped (Windows-only), 0 fail; git-hook-runtime-snapshot 10/10; governance-scope 34/34. The first RED run of windows-private-state is in `evidence/C76-CI-C-A-...-red-evidence.txt`.
- po-human-approval: the C76 case passes with `--test-name-pattern=C76` (see report for the full-file run).

## Not changed / not proven

- The cause of CI-G9 and CI-G10 is still unproven; the next CI run's messages and the `openssl version` line decide. Nothing here relaxes an assurance.
- `po-human-approval.test.mjs` `outsideRepositoryTemp` (:96) was NOT moved to `lib/test-private-tmp.mjs`: that root refuses any location with a `.git` ancestor, and a Linux result identical to today was not demonstrated; CI-A1 owns that module. Left for the coordinator after CI-A1 lands.
- `openssl version` on a Windows runner fails the step if `openssl` is not on PATH there (PowerShell); the briefing asked for the line as written.
- No pin of the old whole messages existed in the touched suites; no existing case was weakened.
