# c70-q — one synchronous spawn helper that closes stdin, on the bootstrap path, with a Codex sandbox replay (candidate 70, slice Q, intake X3)

Apply order: this patch is a delta on top of the held patch C70 waves 1 to 6 and the ADR-0056 T1 addendum (the clone base commit `74eb5ea4`). It does NOT apply to the real checkout before those two; `apply --check` against the C70 integration clone is exit 0. The check test `c70-q-sync-spawn-closes-stdin-in-the-codex-sandbox.check.test.mjs` therefore does not run `git apply`; it asserts that the patch exists, is not empty and touches only the briefed files.
Criterion binding: AC-264 is the closest existing accepted criterion; the PRD and the Spec are unchanged.

## What it adds

- `lib/sync-process.mjs` (write-free, Node builtins only). `spawnSyncClosed(command, args, options)` has the spawnSync result shape:
  - no `input`: stdin is `ignore`, stdout and stderr stay pipes;
  - `input` (string, Buffer or typed array): the bytes are written to a file of mode 0600 in a fresh `mkdtemp` directory (0700) under `os.tmpdir()`, the child gets its read descriptor as stdin, and the directory is removed right after the child exits, also on error, timeout and an absent binary. When the file cannot be created the result is a spawnSync-shaped start failure (`error`, `status: null`), not a throw;
  - an explicit `stdio` from the caller is passed through unchanged;
  - `outputThroughFiles: true` (opt-in, see "Deviations"): stdout and stderr also go through files of the same private directory and come back as Buffer or string (`encoding`), with spawnSync's `maxBuffer` limit reported as `ENOBUFS`.
  - `execFileSyncClosed` is the execFileSync-shaped variant: same return value, the same throw conditions (`Command failed: ...` plus stderr, start failure, timeout, signal), stderr forwarded unless an explicit `stdio` is given. An EPERM is never treated as success; stdin is closed instead.
- Call sites moved onto the helper (the import is aliased, the call text is unchanged): `scripts/pipeline-start-preflight.mjs` (3 sites: lines 183, 252, and the `spawn` default at 618 used at 631), `lib/pipeline-start-preflight-hooks-core.mjs:347`, `lib/pipeline-start-preflight-plugin-core.mjs:91` (`claude|agy|codex plugin list --json`, with `outputThroughFiles: true`), `lib/node-sandbox-probe.mjs:35,75`, `scripts/toolchain-preflight.mjs:207,212`, and the shared tool probe `lib/tool-identity-core.mjs` `runProbe` (default spawn; all git, gitleaks, osv-scanner and semgrep readiness probes go through it, also via `probe-retry.mjs`, which needed no change).
- `lib/tool-identity-core.mjs` `closedProbeEnv` adds `SEMGREP_ENABLE_VERSION_CHECK=0` (see "Deviations").
- `scripts/codex-sandbox-replay.mjs` (header with purpose and usage; row in `docs/operating-tools.md`): runs `node <args>` inside `codex sandbox -P :workspace -C <root>` and inside a network-on profile built with `-c permissions.<name>.extends=":workspace" -c permissions.<name>.network.enabled=true`, and prints the JSON fields that differ; exit 0 none, 1 differing, 2 `codex` not on the PATH, 3 usage or non-JSON output; `--ignore <prefix>` for fields that legitimately differ by sandbox.
- Kernel closure: `lib/sync-process.mjs` is listed in `lib/guard-maintenance-window-kernel-paths-b.mjs` and as a backticked token in the "Protected assets" section of `docs/guard-maintenance-window-threat-model.md`.

## Which calls the replay reaches (measured, not guessed)

A preload that wrapped `spawnSync`, `execFileSync` and `execSync` and logged call sites ran `pipeline-start-preflight.mjs --role goldfish` inside `:workspace`: 99 sync spawns. Default-stdin `spawnSync` calls came back `status 0, error EPERM`; `execFileSync` calls with an explicit `stdio` were fine. By file (before the change):

| File (line) | Sandbox effect | In `write` |
|---|---|---|
| `tool-identity-core.mjs:37` via `toolchain-preflight.mjs` (git, gitleaks, osv-scanner, semgrep probes) | EPERM; semgrep also ETIMEDOUT | yes, moved |
| `toolchain-preflight.mjs:207,212` | EPERM | yes, moved |
| `node-sandbox-probe.mjs:35` | EPERM, probe `unknown` | yes, moved |
| `pipeline-start-preflight-plugin-core.mjs:91` | EPERM and an empty stdout | yes, moved |
| `pipeline-start-preflight-hooks-core.mjs:347`, `pipeline-start-preflight.mjs:183` | EPERM, status read only | yes, moved |
| `governance-scope.mjs:469` (and 452) | Node child on a stdout pipe: 0 bytes, so `GS-RETIREMENT-READBACK-EMPTY` | NO |
| `po-human-approval-part-2.mjs:372` (`openssl version`, stdio pipe) | EPERM, reported as "openssl not on PATH" | NO |
| `worktree-lifecycle-support.mjs:97` (many of the 99 calls), `po-gate-authority-read.mjs:213`, `critical-human-proof-policy-read.mjs:100,119`, `architecture-adoption-authority.mjs:36`, `codex-onboarding-runtime.mjs:220`, `session-cleanup-recovery.mjs:58,96`, `session-cleanup-recovery-support-3.mjs:577`, `po-key-directory.mjs:33` | EPERM, status and stdout still delivered | NO |
| `claude-model-host-observation.mjs:38` (`claude --print`) | ETIMEDOUT at the sandbox edge | NO |

Not reached by the replay and therefore not changed although they are in `write`: `gitleaks-core.mjs`, `security-adapters/semgrep.mjs`, `security-adapters/osv-scanner.mjs` (scan spawns), `pipeline-start-preflight-observe-core.mjs` (no spawn in it).

## RED (before the change) and GREEN

Replay: `node scripts/codex-sandbox-replay.mjs --root <clone> -- plugins/pipeline-core/scripts/pipeline-start-preflight.mjs`, on the clone before any production edit: **45 differing fields**. The replay printed to the terminal and was not captured into an evidence file; these are the verbatim RED lines for the briefed fields (argv lines and long repair texts left out, they carry absolute paths):

```
installedSource: workspace="unknown" | network-on="local-development"
installedVersion: workspace=null | network-on="0.7.0+claude.20261128070151.5820b48"
nextAction.kind: workspace="command" | network-on="advisory"
nextAction.expected.schema: workspace="pipeline.onboarding-init.v1" | network-on="pipeline.plugin-refresh-advisory.v1"
environmentReadiness.findings.8.status: workspace="unknown" | network-on="ok"   (gitleaks: "could not be observed at this execution boundary (execution_environment)")
environmentReadiness.findings.9.status: workspace="unknown" | network-on="ok"   (osv-scanner: same cause)
environmentReadiness.findings.10.status: workspace="unknown" | network-on="ok"  (semgrep: "(probe_timeout)")
nodeSandbox.status: workspace="unknown" | network-on="version-manager-path"
nodeSandbox.ready: workspace=false | network-on=true
rulesetSource.selectedPlugin.id: workspace="pipeline-core@agent-pipeline" | network-on="pipeline-core@agent-pipeline-local"
differing fields: 45
```

The 45 fall in these groups:

- `installedVersion` null / `installedSource` "unknown" against "0.7.0+claude.2026...5820b48" / "local-development"; `rulesetSource.selectedPlugin.id` "pipeline-core@agent-pipeline" against "...-local";
- `nextAction` "command onboarding-init.mjs" against "advisory plugin-refresh";
- `environmentReadiness.findings` gitleaks, osv-scanner "unknown (execution_environment)", semgrep "unknown (probe_timeout)" against "ready";
- `nodeSandbox` `status unknown, ready false` against `version-manager-path, ready true`;
- signing toolchain "openssl-not-on-path" against "probe-environment-unavailable ... (EROFS)";
- `bootstrapPayload.*` digests and sizes and `printedPayload.bytes` (derived from the fields above).

After this patch (in-scope calls only), with `--ignore environmentReadiness.findings.1. --ignore nextAction --ignore bootstrapPayload --ignore printedPayload`: `differing fields: 0`. So `installedVersion`, `installedSource`, `rulesetSource`, gitleaks, osv-scanner, semgrep and `nodeSandbox` no longer differ between `:workspace` and network-on. Without those four ignores 19 fields differ: the signing finding, `nextAction` (argv, executable, kind, schema) and the payload size and digests derived from them.

Ignored fields and why: `environmentReadiness.findings.1.*` (signing toolchain) names a different cause in each profile; the sandbox cause ("probe environment ... EROFS", the home and temporary area) is the legitimate difference the briefing allows, the `:workspace` text "openssl not on PATH" is the misreport from `po-human-approval-part-2.mjs:372`, outside `write`. `.git` writes are `EROFS` in both profiles by design.

## Stop condition: `nextAction` is not GREEN inside `write`

`nextAction` stays `onboarding-init.mjs` in `:workspace` because `readGovernanceEnrollmentRetirement` (`lib/governance-scope.mjs:469`, same pattern at `:452`) runs a Node child (`ENROLLMENT_WRITER inspect-enrollment-retirement`) with `stdio: ['ignore','pipe','pipe']`; under `:workspace` a Node program delivers 0 bytes on a stdout pipe, the readback is empty, `GS-RETIREMENT-READBACK-EMPTY` makes the onboarding lifecycle `enrollment-history-recovery-required`, and the preflight proposes onboarding. The file is outside `write`, so it is not edited. Measured proof that this is the only cause: with a temporary edit in the clone (reverted before the commit; the committed patch does not contain it) routing line 469 through `execFileSyncClosed(..., { encoding, maxBuffer, outputThroughFiles: true })`, the replay with only `environmentReadiness.findings.1.` ignored showed exactly one differing field, `printedPayload.bytes` (13060 against 13099, the length of the signing text). The next slice therefore needs: `governance-scope.mjs:452` and `:469` on `execFileSyncClosed` with `outputThroughFiles: true`, and `po-human-approval-part-2.mjs:372` with stdin `ignore` (or the helper), after which the whole replay should show no differing field except the signing cause text.

## Checks (all run in the clone, one at a time, results read before the next)

- `plugins/pipeline-core/lib/sync-process.test.mjs`: 16 of 16 (new suite).
- `guard-maintenance-window-kernel-closure.test.mjs`: 1 of 1. `pipeline-start-preflight.test.mjs`: 117 of 117. `toolchain-preflight.test.mjs`: 59 of 59.
- Neighbours: `security-readiness.test.mjs`, `toolchain-registry.test.mjs`, `security-adapters/gitleaks.test.mjs`, `security-adapters/trivy.test.mjs`: 77 of 77; `pins/bootstrap-should-refresh-hooks-when-the-plugin-updated`, `codex-advisory-bootstrap`, `pins/agy-driver-dispatch-and-design-routes-incomplete`: 56 of 56.
- The check test of this patch: patch exists and touches only the briefed files.
- Not run: the Full Verify, the architecture boundary check, the inventory and case-completion gates.

## For the Elephant to register

- New lib module `plugins/pipeline-core/lib/sync-process.mjs` and new test file `plugins/pipeline-core/lib/sync-process.test.mjs`: architecture-map owner (same module as the other preflight and tool-identity lib files), a Verify suite entry (a new suite, not registered by this patch), an inventory row.
- New script `scripts/codex-sandbox-replay.mjs`: architecture-map owner and inventory row (listed in `docs/operating-tools.md` by the patch).
- Case-completion row for the new suite `sync-process`: case ids `SP-1` to `SP-16`. No existing suite grew a case.
- Every touched production file is below 1000 lines (`pipeline-start-preflight-observe-core.mjs` is not touched).

## Deviations from the briefing

- `outputThroughFiles` is an extra opt-in option of the helper that the briefing did not ask for. Measurement in the sandbox: `claude plugin list --json` on a stdout pipe exits 0 with 0 bytes, with a file as stdout it returns all 1974 bytes (git on a pipe is fine). Without it `installedVersion` cannot become GREEN. Only `readInstalledPluginList` uses it. The earlier measurement page said stdout was delivered; that holds for native programs, not for Node programs.
- `SEMGREP_ENABLE_VERSION_CHECK=0` in `closedProbeEnv` is not a stdin fix. `semgrep --version` in `:workspace` waits for its version-check request until the timeout (ETIMEDOUT after 15 s; 0.8 s with the variable set), which reported semgrep `unknown (probe_timeout)`. A readiness probe needs no version request. It is a fixed entry that a caller's `probeEnv` cannot override (`SP-16`), and it is in the file that is in `write`; the semgrep readiness file is not touched. It is the only change that is neither a stdin nor an output-pipe change.
- `outputThroughFiles` cannot kill a child early on a `maxBuffer` overflow (the child has exited when its files are read); it reports the overflow as spawnSync does (`error.code ENOBUFS`, `status: null`, `signal: "SIGTERM"`) so a caller that reads only `.status` fails closed (`SP-14`). A runaway child is bounded only by its `timeout`.
- Evidence form: the checks were run through the clone helper `test-in.mjs` and the replay script, not through `capture-evidence.mjs`; no machine-written evidence file exists. The counts above are the helper's printed summary lines.
- Briefing inconsistency: the DoD line says the check proves the patch "applies to the real HEAD"; the facts and the check file's own brief say it must not run `git apply` (the patch is a delta on C70 waves 1 to 6). The check follows the facts; `apply --check` against the C70 integration clone is exit 0, against the real repository it is expected to fail.
- Test-first: the new cases were written before the helper and run RED, but the RED run failed on the missing module (a harness-level failure, not a missing-behaviour assertion), so no `testFirst` evidence is claimed; the missing-behaviour RED is the 45-field replay diff above. No RED evidence file was written in the real checkout.

## Not changed / not proven

- Synchronous spawns elsewhere stay as they are: a raw count over `plugins`, `harness` and `scripts` (tests excluded) is 681 call sites of `spawnSync`, `execFileSync` and `execSync` in 354 files, 7 files mention the helper (6 callers, the kernel list). A ratchet over them is a separate slice.
- `acceptSuccessfulEperm` in `runProbe` and the EPERM retry in `probe-retry.mjs` stay; with stdin closed they no longer trigger for these probes, and removing them is not needed for this slice.
- The replay and the helper were measured on Linux only; the Windows branch of the helper (`ignore`, a file descriptor) is not run. The cause of the sandbox behaviour (a refused close of the stdin pipe, and the lost stdout of a Node child on a pipe) is inferred from the measurements, not traced.
- Same failure class, unmeasured: `pipeline-start-preflight.mjs:631` (the Codex-runner Critic route start probe) spawns a Node child with default pipes. The caller reads the receipt file, and `run.stderr` only for a failure code, so a lost stderr pipe would only degrade the failure detail. It is reached only for runner `codex`, the replay ran as `claude`, so no `outputThroughFiles` was added there. Its stdin is now closed through the import swap.
- Whether the Codex host runs hooks inside its sandbox is still unmeasured.
- The cases run outside the sandbox; the in-sandbox check is the replay script, which needs `codex` on the PATH and is not part of any suite.
