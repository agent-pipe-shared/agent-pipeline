# c70-q2 — the governance retirement readback and the openssl readiness probe run through the sync-process helper (candidate 70, slice Q2, intake X3)

Apply order: this patch is a delta on top of the held patch C70 waves 1 to 6, slice Q (`c70-q-sync-spawn-closes-stdin-in-the-codex-sandbox`) and the ADR-0056 T1 addendum (the clone base commit `ec51e5134`). It does NOT apply to the real checkout before those; `apply --check` against the C70 integration clone is exit 0, against the real repository it is expected to fail. The check test `c70-q2-governance-readback-and-openssl-probe-in-the-codex-sandbox.check.test.mjs` therefore does not run `git apply`; it asserts that the patch exists, is not empty and touches only the four briefed files.
Criterion binding: AC-264 is the closest existing accepted criterion; the PRD and the Spec are unchanged.

## What it changes

- `lib/governance-scope.mjs`: `execFileSync` (node:child_process) is replaced by `execFileSyncClosed` (`./sync-process.mjs`) at both Node-child sites.
  - `invokeEnrollmentRetirement` (the retirement writer): `{ encoding: 'utf8', maxBuffer: 4194304, outputThroughFiles: true }` instead of `stdio: ['ignore','pipe','pipe']`.
  - `readGovernanceEnrollmentRetirement`: the default of the injected `exec` seam is now `execFileSyncClosed`, called with the same options. An injected `exec` is called exactly as before (same command, same argument vector, same string result handling); only the options object differs (no `stdio`, `outputThroughFiles: true`). The `GS-RETIREMENT-READBACK-EMPTY` refusal for a real empty output (and its typed `nextAction`) and `GS-RETIREMENT-READBACK-INVALID` are unchanged.
- `scripts/po-human-approval-part-2.mjs`:
  - `spawnOpenssl`: the real spawn (not the injected test seam) calls `spawnSyncClosed` instead of `spawnSync`. With no `stdio` in the options the child gets stdin `ignore`; an explicit `stdio` is passed through unchanged by the helper. The injected-spawn branch is untouched.
  - `runOpenssl` (the passphrase prompt, `stdio: "inherit"`) is NOT changed and still inherits the terminal (case C70-Q2-3 asserts it).
  - `probeSigningToolchain`: the probe options carried an explicit `stdio: "pipe"` (line 535). See "Deviations": that one word is removed, `pipe` is the spawnSync default anyway.

## RED (before the change) and GREEN

Replay: `node scripts/codex-sandbox-replay.mjs --root <clone> -- plugins/pipeline-core/scripts/pipeline-start-preflight.mjs` (the replay header: `--root` is the working directory of both runs, `--ignore <prefix>` leaves out a legitimate difference; no ignore flag used in either run below).

RED, clone at `ec51e5134` plus the new cases only (no production edit): **19 differing fields**. Verbatim lines for the briefed fields (the long repair text and argv lines are shortened, they carry absolute paths):

```
environmentReadiness.findings.1.cause: workspace="openssl-not-on-path: the name openssl is not found on the PATH of this terminal" | network-on="probe-environment-unavailable: the throwaway material for the round trip could not be prepared (EROFS)"
environmentReadiness.findings.1.repair.prerequisite: workspace="openssl-on-path" | network-on="probe-environment"
nextAction.executable: workspace="node" | network-on=null
nextAction.expected.schema: workspace="pipeline.onboarding-init.v1" | network-on="pipeline.plugin-refresh-advisory.v1"
nextAction.kind: workspace="command" | network-on="advisory"
printedPayload.bytes: workspace=13535 | network-on=13357
differing fields: 19
```

(The other 13 lines are the `nextAction.argv.*`, `environmentReadiness.findings.1.repair.summary` and the `bootstrapPayload.*` digests and sizes derived from them.)

GREEN, clone at `a467d02fd` (the patch): `differing fields: 0`, exit 0, **with no `--ignore` flag at all**. That is stronger than the Q notes asked: the signing-toolchain finding no longer differs either, because `:workspace` now reaches the same `probe-environment-unavailable ... (EROFS)` answer as network-on instead of the false "openssl not on PATH". `nextAction` is the same `advisory` / `pipeline.plugin-refresh-advisory.v1` in both profiles.

## Cases (new, test-first: RED before the production edit, GREEN after)

- Suite `plugins/pipeline-core/lib/governance-scope.test.mjs` (case-completion row: the declared count `23` becomes `25`; new ids `RC14C024`, `RC14C025`, appended at the end so no existing id moves):
  - `C70-Q2-1` an injected `exec` receives no `stdio`, `outputThroughFiles: true`, `encoding: 'utf8'`, `maxBuffer: 4194304`, the node executable and the `inspect-enrollment-retirement` vector; a valid inspection returns its journal; an empty/whitespace output is still `GS-RETIREMENT-READBACK-EMPTY` with its typed `nextAction`.
  - `C70-Q2-2` source pin: no `execFileSync(` and no `stdio:[` is left in the module, the default is `exec=execFileSyncClosed`, exactly one writer call and two `outputThroughFiles:true`. This is how site `invokeEnrollmentRetirement` is covered, it has no injection seam and adding one would be code the briefing did not ask for. Its real run (retire/activate flows) stays covered by the existing real-Git cases of the same suite, which pass with the default route.
- Suite `plugins/pipeline-core/scripts/po-human-approval.test.mjs` (no case-completion row in this suite; three plain cases, inserted after R7-6b(i)):
  - `C70-Q2-1` the real spawn runs a fake `openssl` found on a controlled PATH that reports the kind of its stdin: `closed` (a character device) with no stdio named. POSIX only (skipped on win32).
  - `C70-Q2-2` the same with an explicit `stdio: ["pipe","pipe","pipe"]`: reported `pipe`, i.e. passed through unchanged. POSIX only.
  - `C70-Q2-3` through the real `sign-intent` flow with a stub spawn: every readiness call (`version`, the throwaway sign and verify) names no `stdio`; every call that touches the PO key (the signing spawn) has `stdio: "inherit"`.
- RED runs: governance cases `RC14C024` and `RC14C025` failed on the `stdio` assertion and on the leftover `execFileSync(`; po-human-approval `C70-Q2-1` (`actual 'pipe', expected 'closed'`) and `C70-Q2-3` (`actual 'pipe', expected undefined`) failed; `C70-Q2-2` passed before and after by design (it guards the passthrough). All were assertion failures on missing behaviour, not harness errors. No RED evidence file was written in the real checkout.

## Checks (all run in the clone, one at a time, results read before the next)

- `plugins/pipeline-core/lib/governance-scope.test.mjs`: 29 of 29 (RED run: 27 of 29).
- `plugins/pipeline-core/scripts/po-human-approval.test.mjs`: 262 of 262 (RED run, name filter `C70-Q2`: 1 of 3).
- `plugins/pipeline-core/scripts/pipeline-start-preflight.test.mjs`: 117 of 117.
- `plugins/pipeline-core/lib/guard-maintenance-window-kernel-closure.test.mjs`: 1 of 1.
- The check test of this patch: patch exists and touches only the four briefed files.
- Not run: the Full Verify, the architecture boundary check, the inventory and case-completion gates, `sync-process.test.mjs`.

## For the Elephant to register

- Case-completion row for the suite `governance-scope`: count 23 to 25, ids `RC14C024` and `RC14C025`. The suite `po-human-approval` has no completion row (3 new cases `C70-Q2-1` to `C70-Q2-3`); the inventory counts of both suites change.
- No new file in the product tree; every touched production file stays far below 1000 lines (`governance-scope.mjs` 497, `po-human-approval-part-2.mjs` 849).
- `governance-scope.mjs` now imports `sync-process.mjs`, which is in the kernel closure list (kernel-closure test: 1 of 1 green).

## Deviations from the briefing

- Briefing fact 2 says the readiness probe passes no stdio. It does: `probeSigningToolchain` built `{ cwd, stdio: "pipe", encoding, timeout, maxBuffer }`, and an explicit stdio is passed through by design, so the helper alone would not have helped. The `stdio: "pipe"` entry is removed (same file, in scope; `pipe` is spawnSync's default, so nothing else changes for a caller without the helper; no existing case reads that option). This is the one edit the briefing's mechanism needs beyond its listed lines. It also makes the throwaway sign and verify calls of the probe use the closed stdin, which is intended.
- `C70-Q2-2` of the governance suite is a source pin, not a behavioural case (see above); the briefing asked for an injected spawn per site and the writer site has no seam.
- Evidence form: checks ran through the clone helper `test-in.mjs` and the replay script, not through `capture-evidence.mjs`; the counts above are the helper's printed summary lines, not a machine-written evidence file.

## Not changed / not proven

- `runOpenssl` and every spawn that inherits the terminal are untouched. The injected-spawn test seam of `spawnOpenssl` is untouched.
- The other raw sync spawns listed in the Q notes (`worktree-lifecycle-support.mjs:97`, `po-gate-authority-read.mjs:213`, `critical-human-proof-policy-read.mjs`, `architecture-adoption-authority.mjs`, `codex-onboarding-runtime.mjs`, `session-cleanup-recovery*.mjs`, `po-key-directory.mjs`, `claude-model-host-observation.mjs`) stay as they are; the replay shows no differing field, so none changes the preflight answer. A ratchet over them stays a separate slice.
- The replay measures the bootstrap preflight for runner `claude` on Linux only; the Windows branch of the helper is not run, and the `C70-Q2-1/2` openssl cases skip on win32. The in-sandbox check is the replay script, which needs `codex` on the PATH and is not part of any suite.
- The sandbox cause itself (a refused stdin pipe close, a Node child's stdout pipe losing its bytes) is inferred from the measurements, not traced.
- The signing readiness in `:workspace` now reports the sandbox's real cause (`EROFS`, the home and temporary area), not a missing openssl; whether a PO can run the signing ceremony inside that sandbox is not changed or measured here.
