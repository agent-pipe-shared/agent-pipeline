# c78-w5-claude-toil-guards-semgrep — C78 W5-1 (Claude 070_17 Greenfield CLD17-3/4/5/6/8)

Apply order: developed and verified stacked on candidate `cbb043d5dae8` + `c78-chain/01-c6ce418b2.patch` through `08-cb6dd3181.patch` + `c78-w4-split-delta-economy.patch` + `c78-w4-land-wave-red-3a.patch` + `c78-w4b-critic-routing-neon-carbon.patch` + `c78-w4b-agy-integrate-preserve-polish.patch` (also passes `git apply --check` directly on `cbb043d5dae8`). Touches only:
- `plugins/pipeline-core/security/semgrep/pipeline.yml`
- `plugins/pipeline-core/config/security/semgrep-default-rules.test.mjs`
- `plugins/pipeline-core/lib/human-guard-override-c34-1-core.mjs`
- `plugins/pipeline-core/lib/human-guard-override.test.mjs`
- `plugins/pipeline-core/scripts/guard-human-override.test.mjs`
- `plugins/pipeline-core/lib/guard/devplan-shell-lane.mjs`
- `plugins/pipeline-core/lib/guard/g23-read-help.test.mjs`
- `plugins/pipeline-core/lib/finish-feature-close-messages.mjs`
- `plugins/pipeline-core/scripts/finish-feature.test.mjs`
- `harness/scripts/generate-agent-obligations.mjs`
- `templates/prompts/agent-obligations.md`
- `plugins/pipeline-core/templates/prompts/agent-obligations.md`

Criterion binding: AC-264 (`specs/sprint-alfred-epic/spec.md`).

## Cause (Claude 070_17 greenfield findings CLD17-3, CLD17-4, CLD17-5, CLD17-6, CLD17-8)

1. **CLD17-3**: `pipeline-default-postmessage-no-origin-check` in `plugins/pipeline-core/security/semgrep/pipeline.yml` matched every `$W.addEventListener("message", ...)` and `$W.onmessage = ...` without checking `event.origin`, flagging strictly same-origin `BroadcastChannel` instances as false positives.
2. **CLD17-4**: `DEFAULT_TTL_MS` in `plugins/pipeline-core/lib/human-guard-override-c34-1-core.mjs` was `30 * 60_000` (30 minutes), causing human-guard-override windows to expire before PO signing in longer greenfield turns.
3. **CLD17-5 / CLD17-6**: In `plugins/pipeline-core/lib/guard/devplan-shell-lane.mjs`, compound or unparseable commands (such as `git status --short && rm scratch/probe.txt`) fell back through `extractShellWriteTargets()` on the `"unparsed-command"` lane with `candidate = "git"`, causing `devPlanGateVerdict()` to emit the misleading `"git" is a product path` / `File: git` message. In addition, `agent-obligations.md` §1 did not concisely contrast admitted bounded read-only `&&` chains with refused mixed read+write `&&` chains.
4. **CLD17-8**: `stageZeroCommitsWithoutTest()` in `plugins/pipeline-core/lib/finish-feature-close-messages.mjs` skipped evidence-only commits and commits touching test files, so Stage-0 governance/docs/spec/architecture-only commits produced false-positive `qualityGaps` warnings claiming product files changed without a test.

## Delivered

- `plugins/pipeline-core/security/semgrep/pipeline.yml` (`pipeline-default-postmessage-no-origin-check`): added `pattern-not` and `pattern-not-inside` clauses excluding direct `new BroadcastChannel(...)` chains, variable/property assignments (`=`, `const`, `let`, `var`), and class field / class method `new BroadcastChannel(...)` assignments, while keeping `window.addEventListener("message", ...)` and `window.onmessage = ...` caught (including alongside `BroadcastChannel`). Added 5 fixtures (4 BroadcastChannel/origin-negative + 2 positive controls) in `plugins/pipeline-core/config/security/semgrep-default-rules.test.mjs`.
- `plugins/pipeline-core/lib/human-guard-override-c34-1-core.mjs`: raised `DEFAULT_TTL_MS` from `30 * 60_000` to `120 * 60_000` (2 hours) and updated its comment (no security widening: requests remain bound to `toolInputSha256`, plugin identity, policy preimage, HEAD, tree, and `statusSha256`). Updated the non-protected TTL/window assertions in `plugins/pipeline-core/lib/human-guard-override.test.mjs` and `plugins/pipeline-core/scripts/guard-human-override.test.mjs`.
- `plugins/pipeline-core/lib/guard/devplan-shell-lane.mjs`: handled `lane === "unparsed-command" || lane === "unparsed"` by rewriting `"${candidate}" is a product path` into `the compound or unparseable shell command (contains an unapproved operator such as &&, ||, or ; with a non-read-only segment) cannot be inspected by this gate (run each command as its own tool call)` and rewriting `File: ${candidate}` into `File: none (compound/unparseable shell command; candidate token '${candidate}' could not be parsed safely)`. Added unit assertions in `plugins/pipeline-core/lib/guard/g23-read-help.test.mjs` (G23C007) for `devPlanShellRefusalHit` on both bounded read-only `&&` (`git status --short && git log -1`) and mixed read+write `&&` (`git status --short && rm scratch/probe.txt`) in active-draft and no-feature fixtures.
- `harness/scripts/generate-agent-obligations.mjs`, `templates/prompts/agent-obligations.md`, and `plugins/pipeline-core/templates/prompts/agent-obligations.md`: added the concise sentence in §1 clarifying that bounded read-only `&&` chains (`git status --short && git log -1`) are admitted while mixed read+write `&&` chains are refused (run each command separately), keeping both copies byte-identical to the generator.
- `plugins/pipeline-core/lib/finish-feature-close-messages.mjs` (`stageZeroCommitsWithoutTest`): added `GOVERNANCE_OR_DOC_PATH` and skipped Stage-0 commits where `paths.every((path) => isEvidencePath(path, featureId) || GOVERNANCE_OR_DOC_PATH.test(path))`, while continuing to warn on product-only or mixed doc+product Stage-0 commits without tests. Added unit test in `plugins/pipeline-core/scripts/finish-feature.test.mjs`.

## Deliberately not changed

- Protected test files (`pipeline-state.test.mjs`, `guard-push*.test.mjs`, `guard-git.test.mjs`), `native-goldfish-host-finalizer.mjs`, `critic-dispatch-preflight.mjs`, `usage-ledger-core.mjs`, `plugins/pipeline-core/reader-inputs/`, and `plugins/pipeline-core/lib/doc-reader-documentation-snapshot.mjs`.
- `plugins/pipeline-core/scripts/guard-human-override.test.mjs` line 792 (`prepare-for-signature emits the exact §3.3 output shape, with real resolved script paths and a reproducible intentSha256`): pre-existing failure on base commit `cbb043d5dae8` due to `poNow`/`signAndWaitPair` in stdout JSON; left untouched.

## Checks (in stacked clone `scratch/clones/c78-w5-guards` and worktree root)

- RED (before production edit): `evidence/c78-w5-claude-toil-guards-semgrep-red-evidence.txt` — Semgrep `182/185` (3 BroadcastChannel FPs failed), HGO TTL/window `2` failed + `1` failed, `g23-read-help.test.mjs` `14/15` (`G23C007` failed on `File: git`), `finish-feature.test.mjs` `1` failed (`governance/docs-only stage-0 commit must not warn`), exit code `1`.
- `semgrep-default-rules.test.mjs`: `185/185 cases passed` (real `semgrep` binary), exit code `0`.
- `generate-agent-obligations.test.mjs`: `27/27 pass` (`0` fail, `0` skipped), exit code `0`.
- `g23-read-help.test.mjs`: `15/15 pass` (`0` fail, `0` skipped), exit code `0`.
- `human-guard-override.test.mjs`: `202/203 pass` (`0` fail, `1` skipped), exit code `0`.
- `guard-human-override.test.mjs`: `40/41 pass` (`1` fail: `prepare-for-signature emits the exact §3.3 output shape, with real resolved script paths and a reproducible intentSha256` at line 792, independently confirmed red at base commit `cbb043d5dae8`), exit code `1`.
- `finish-feature.test.mjs`: `237/237 pass` (`0` fail, `0` skipped), exit code `0`.
- `guard-devplan.test.mjs`: `1/1 pass` (`0` fail, `0` skipped), exit code `0`.
- `guard-maintenance-window-kernel-closure.test.mjs`: `11 passed, 0 failed` (`GMWKC01`–`GMWKC10`), exit code `0`.
- `post-sitting-checks.mjs`: `10 of 10 checks GREEN` (`architecture-boundary`: `exit 0: no findings`), exit code `0`.
- `specs/sprint-alfred-epic/evidence/held-patches/c78-w5-claude-toil-guards-semgrep.check.test.mjs`: verified on final worktree state.
