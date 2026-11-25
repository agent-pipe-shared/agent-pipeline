# c66-f23 — a product edit with no active feature is refused (ADR-0119, greenfield 070_10 finding F23)

Required apply order: **after c66b** (this patch is the delta `c66b..HEAD` and edits the same guard files); it does not apply to a checkout without c66b. Criterion binding: AC-175 is the closest existing accepted criterion; the PRD and the Spec are unchanged.

## What it does

- `lib/guard-devplan-policy.mjs`: `noActiveFeatureProductEditAdvisory(relPath, normalizedPath, gate, {state, projectDir, readIntakeProfile})` keeps its name, its silent-path list and its `{code, text}` shape and gains `blocking`.
  With `gates.dev-plan` blocking it returns the refusal text, with `warn` the warning as before (ADR-0119 Decision 1).
  `devPlanGateVerdict` returns `{verdict: "block", reason}` for the blocking case and keeps `{verdict: "allow", advisory, advisoryCode}` for warn mode, which is what the shell lane reads.
  Text (Decision 5): names `pipeline-state.mjs set-feature --id <id> --plan-path specs/<id>/prd.md`, then `submit-plan --by <name> --profile mini`, and says the mini approval needs the PO's signature in signature mode.
  While the plan profile is still the onboarding intake profile (no feature closed yet, and `state.selectedProfile`, else the intake checkpoint profile, is not `mini`) it names the PO profile change instead
  (`po-authority-acknowledge-plan ... --profile mini --reason ...`, then `po-authority-acknowledge-apply`, then `submit-plan --profile mini`), because a mini would be refused. The intake is read lazily (`createRequire`, no import cost on every hook start);
  a read fault falls to the mini text, so the refusal never becomes unrunnable.
- `hooks/guard-devplan.mjs`: its own emit path gets the block branch (`emit(2)`), like the closed-feature denial; warn mode keeps the stdout context plus exit 0. NotebookEdit and apply_patch reach this hook (and the apply-patch fan-out) through the existing tool-target extraction, so one branch covers Edit, Write, NotebookEdit and apply_patch.
- `lib/guard/devplan-shell-lane.mjs`: the verdict already flows through the lane (`result.verdict === "block"`); the only change is the rendering of the refusal. The generic "implementation is written only once the approved design has entered the implementation phase" paragraph does not fit a no-feature refusal, so that code gets a short rendering (reason, lane, override guidance).
- Tests restated by decision (QG-04): DP05 of `guard-devplan.test.mjs` (warning pin -> refusal), the apply-patch "valid Add/Update/Delete/Move" case, and the C34-F2 policy case. The silent-path pins (DP05b/c, between-feature loop) are unchanged and green.
  New cases: F23-a..m in `guard-devplan.test.mjs` (Write, absolute path, backslash/traversal, NotebookEdit, six silent paths, shell `cp`/`mv` through the lifecycle guard, redirect/`tee`/`npm init -y` through the dev-plan shell lane, silent shell paths, warn mode, gate off, no State, `exemptPaths`, locked profile, closed-feature profile);
  two policy tests (verdicts incl. `forceLifecycleGate`, `stagedCommit`, `evaluateStagedDevPlanPaths`, silent paths; profile-lock wording with an injected intake reader).

## RED before the change (inside the clone, original code)

- `guard-devplan-policy.test.mjs`: 3 of 12 failed (restated C34-F2 case `actual: 'allow', expected: 'block'`; both new F23 tests).
- `guard-devplan.test.mjs`: FAIL DP05 (`exit 0 (expected 2) ... WARNING (GUARD-DEVPLAN-NO-ACTIVE-FEATURE, ADR-0113)`), F23-a, b, c, d, f, l, m (all `exit 0`); F23-g for redirect spellings failed for a test-side reason (the lifecycle guard's own grammar refuses redirects first, `GUARD-REDIRECT-UNAPPROVED`), so redirect and `tee` are asserted through `devPlanShellRefusalHit` instead (cases F23-f2/g/g2 were written after that RED run and were not run against the original code).
- `guard-apply-patch.test.mjs`: the restated "valid Add/Update/Delete/Move" case failed on the old warning text.

## GREEN after

`guard-devplan-policy.test.mjs` 12/12, `guard-devplan.test.mjs` PASS (suite exit 0), `guard-apply-patch.test.mjs` exit 0 (28 cases), `guard-el01-tripwire.test.mjs` exit 0 (TP-09b unchanged), `pins/agy-el01-write-authorization-gap.test.mjs` 27/27.

## Not changed

- The silent paths (`docs/`, `backlog/`, `specs/`, `.claude/`, `.agent-pipeline/`, `scratch/`, `HISTORY.md`, `telemetry/`, onboarding scaffold, `exemptPaths`), the closed-feature artifact protection, no State / no manifest / gate off (admit as before), staged commits and the `forceLifecycleGate` path for opaque scripts and package managers.
- No new test file; no registration needed.

## Not proven / to read

- `npm init -y` (lane `package-manager-init`, candidate `package.json`, no `forceLifecycleGate`) is now refused with no active feature, like any direct product write; ADR-0119 Decision 4 names package managers as outside the refusal. The patch does not special-case it; if the PO reads Decision 4 as covering `npm init -y`, it needs a decision (a `forceLifecycleGate` on that lane would admit it).
- The "profile locked" wording is pinned with an injected intake reader and a `selectedProfile` fixture; the real intake checkpoint reader (`createRequire` of `onboarding-continuity-c34-7.mjs`) was not exercised against a real onboarded repository. Whether a `po-authority-acknowledge-plan --profile` is accepted before `set-feature` was read (it needs a draft lifecycle), so the text orders `set-feature` first; no live ceremony was run.
- Other suites that may edit a product path under a no-feature State (three-runner happy path pins, the lifecycle-ready suites, close/finish suites) were not run; the full Verify is the Coordinator's.
- The check test asserts the patch exists and touches only the six briefed files; it does not run `git apply` (delta on c66b). `apply --check` against the c66c slice clone: exit 0 (the real repository without c66b: expected not to apply).
