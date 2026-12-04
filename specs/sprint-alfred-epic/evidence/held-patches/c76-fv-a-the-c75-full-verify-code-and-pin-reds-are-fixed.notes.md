# c76 FV-A: the C75 Full Verify code and pin reds are fixed

Applies on the C75 chain plus the C76 intake commits (base `ab6401ed8`). Criterion binding: AC-264 is the closest existing accepted criterion (fresh bounded attempt under its unchanged Spec text); the PRD and the Spec are unchanged.

## What it changes

1. `sync-spawn-stdin-check`: stdin is closed at every flagged site, no baseline raised.
   - `scripts/onboarding-init.mjs`: the `--version` probe passes `stdio: ["ignore", "pipe", "pipe"]`; the git-environment wrapper (was `spawnSync`, options spread) now calls `spawnSyncClosed` from `lib/sync-process.mjs` (import added), which honours a caller `stdio` or `input` unchanged. Baseline entry for the file lowered 1 -> 0 with `--write-baseline`.
   - `lib/native-goldfish-host-state-part-3.mjs` (`deriveGit`) and `lib/run-audit-manifest.mjs` (`gitCommonDir`, `notInPushedHistory`): `stdio: ["ignore", "pipe", "pipe"]` added; stdin only.
2. `pin-onboarding-test-runner-reports-async-pass-before-settlement-tests`: the closure case ("every relative import reachable from the copied scanner modules is itself in the copy list") found `scripts/toolchain-preflight.mjs -> ./po-human-approval.mjs` (two sites) and `-> ./check-clone-provisioning.mjs`. Both are `await import(...)` inside report functions that the scan path (`security-scan-cli-support` -> `openRequiredScannerFindings`) never calls; the fixture's own COPY_MAP comment already states that its dynamic imports are lazy and off the scan path. The pin now exempts exactly those two lazy specs of that one file (a commented `LAZY_NOT_ON_SCAN_PATH` map); every other relative import of every copied module, static or dynamic, is still required in the copy list. The A2 suite (and its real SECGATE-2 fixture case) is green with the unchanged COPY_MAP.
3. `pin-greenfield-machine-output-and-skill-budget-tests` ("each lazy reference stays under its per-file byte bound"): `happy-path.md` 34281 B -> 32720 B (bound 32768 B, not raised). Sections 5 (Push) and 6 (Release) moved verbatim into the new `references/release.md`; the guide keeps both headings and a one-line pointer each. No string that another pin reads from the guide was moved (the Observation-boundary table row and line, the telemetry step, the "Gaps this guide does not close" heading, the runbook-named steps stay). There is no vendored copy of the file.
4. `verify-case-completion-registry-tests` VCR01: ten pinned `top-level-assertions`/`node-test-single` site counts restated to the numbers measured with the unchanged classifier, each in its own commented hunk: architecture-prospective-materialization 87->128, c73-guard-follow-ups 67->112, critic-packet-release 31->34, design-course-coordinator 10->12, design-course-session 66->82, g23-quoted-pipeline-reads 30->33, g23-read-help 96->103, native-goldfish-host-state-fanout 97->115, slice-queue-cli 332->358, slice-queue 380->384. All are files C75 extended. The CLI registry check was already valid.

New cases: none added to any suite (no case-completion row to refresh). The check test of this package has three cases (patch exists, applies, touches only the named files).

## Not changed / not proven

- `project-onboarding-v3.test.mjs` COPY_MAP (the fixture copy list) is outside this write scope and is untouched; item 2 was solved in the pin, not by growing the copy list. If the PO prefers the copy list to carry `po-human-approval.mjs` and `check-clone-provisioning.mjs` with their own closure, that is a change to that test file.
- Closing stdin on the git-environment wrapper in onboarding-init changes the spawn route only for calls that passed neither `stdio` nor `input`.
- The full Verify run was not made. The other C75 Full Verify reds are other slices.
