# C75 S — the onboarding suite defers the scanners its fixture machine lacks and copies the toolchain preflight (GW-17 and C75 A follow-up)

Applies after the C75 chain (it edits only `plugins/pipeline-core/lib/project-onboarding-v3.test.mjs`). Criterion binding: AC-264 is the closest existing accepted criterion; the PRD and the Spec are unchanged.

## What it changes (test side only)

- Public onboarding handover (codex, claude, antigravity), `NVA-R40-PROJDRIFT` and the seeded dev-plan gate: the plan gate names every scanner the close requires since C75 GW-17, and under `--private-home` the machine holds none, so `set-phase implementation` refused with two open points (`SEC-CLOSE-SCANNER-NOT-EXECUTED`, gitleaks and semgrep `binary_missing`).
  The fixture now records the C28e deferral for those scanners, the route `project-onboarding-e2e.test.mjs` took in commit 'test: C75 GW-17 a synthetic onboarding chain probes no real scanner, ...':
  - the three `pipelineStateRun` helpers (`state()`) inject `readToolDeferral: C75_FIXTURE_TOOL_DEFERRAL`;
  - `setPhaseWithVerifyCommand` runs on the source-defaults route (only `dir` and `now` may be injected), so it cannot take that reader. It records the deferrals (gitleaks, osv-scanner, semgrep) with the real `recordToolDeferral` in a disposable fixture home and points `HOME`/`USERPROFILE` at it for that one call, then restores both and removes the home.
- SECGATE-2 (installed-plugin shape): the case's hand-kept `COPY_MAP` now copies `scripts/toolchain-preflight.mjs` (imported by `scripts/security-scan-cli-support.mjs`) and its static local import closure: `lib/sbom-close.mjs`, `sbom-node-adapter.mjs`, `sbom-manifest.mjs`, `sbom-lockfile-readers.mjs`, `entrypoint.mjs`, `toolchain-deferrals.mjs`, `machine-plane.mjs`, and `scripts/security-readiness/{gitleaks,osv-scanner,semgrep,trivy}-readiness.mjs` plus `probe-retry.mjs`. The closure was traced by following every static local import; `toolchain-preflight.mjs` also has dynamic imports (po-human-approval, check-clone-provisioning, hook installers) on attended-report paths only, which the scan CLI never runs.

## Not changed

- No production file. The plan-gate scanner check is not weakened and no scanner readiness is stubbed; a machine that has the scanners reads them as ready and never consults the deferral. No case assertion was changed to accept the refusal, no case id was added.
- `state()` helpers at the later cases of the suite (not named by the briefing) are untouched.

## Not proven

- The full Verify run was not made. The suite was run through the clone-slice runner (see the report for the counts of the `--private-home` and real-HOME runs).
