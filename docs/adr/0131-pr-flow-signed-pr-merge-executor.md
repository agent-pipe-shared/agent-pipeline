# PO-authorized `pr-flow` PR-merge executor and read-only `gh` search parity

> Agent-Pipeline · Sprint Alfred · as of 2026-12-13

> **Accepted as ADR-0131 on 2026-12-13.** Numbered in the act of acceptance per
> [ADR-0069](0069-adr-numbers-are-allocated-at-acceptance.md) Decision 2. Decided by the PO on
> 2026-12-13 (Option 1 — combined Push + PR-Merge authorization with closed executor + side-finding fix).

**Status:** accepted (2026-12-13)

**Relates to:** ADR-0056 (push approval mode), ADR-0061 (uniform human approval ceremony),
ADR-0077 (destination-bound push approvals), ADR-0090 (evidence follows every push),
ADR-0106 (signed product acceptance), ADR-0122 (Verify result reuse).

## Context

Two concrete friction items surfaced on consumer projects using `branchModel: "pr-flow"` with
GitHub branch protection / rulesets requiring pull requests into `main` (direct pushes blocked,
zero bypass actors) and `gates.push_approval: "signature"`:

1. **No PO-authorizable PR-merge path in `pr-flow`:**
   - After closing a feature locally, the PO already produces three Ed25519 signatures (plan
     approval, final product acceptance, and feature-branch push authorization). The agent pushes
     the feature branch and opens the PR via `gh pr create --base main --head <feature>`, but
     must stop one step before delivery completion because `hooks/guard-push.mjs` → `lib/gh-cmd.mjs`
     unconditionally refuses `gh pr merge`, REST `/pulls/*/merge`, and GraphQL
     `mergePullRequest`/`enablePullRequestAutoMerge` (`DELIVERY-UNSUPPORTED-PLATFORM-MERGE`).
   - Requiring the PO to run `gh pr merge <N> --merge --delete-branch` manually at the end of
     every feature adds unnecessary toil and causes `gh pr merge --delete-branch` to switch the
     local checkout onto `main` and pull, which collides with open IDE/editor file locks on Windows.
2. **Read-only search false positive and misleading HGO recovery on `DELIVERY-*` refusals:**
   - A read-only diagnostic command such as `rg -n "pr merge|gh pr" <paths>` matched the raw token
     pattern `gh pr` in `lib/gh-cmd.mjs` and was refused as `DELIVERY-GH-UNCLASSIFIED` even though
     `provenReadOnlySearch` in `guard-push.mjs` already proves that every shell segment is an
     admitted read-only search (`rg|grep|head|tail`).
   - Non-push `DELIVERY-*` refusals in `lib/human-guard-override-c34-3-core.mjs` fell through to
     `HGO-NARROWER-PUBLICATION-REQUIRED`, erroneously proposing `publication-executor.mjs
     --destination-ref refs/heads/main` for a refused `gh` or `rg` command.

## Decision

### 1. Combined 1-signature Push + PR-Merge authorization (no fourth signature)

- Extend the signed `kind: "push"` subject with an optional closed `prMerge` binding object
  (`schema: "pipeline.pr-merge-binding.v1"`):
  `{ schema, baseRef, mergeMethod: "merge"|"squash"|"rebase", deleteRemoteBranch: boolean, repositoryFingerprint }`.
- When absent, the push subject and verification remain 100 % byte-identical to prior behavior.
- When present (`push-init.mjs --pr-merge [--pr-base refs/heads/main] [--merge-method merge|squash|rebase] [--delete-remote-branch true|false]`):
  - `baseRef` must be a valid `refs/heads/<branch>` distinct from the pushed `destination`
    (`PR-MERGE-SELF-TARGET` otherwise), and `repositoryFingerprint` binds the resolved remote
    identity (`resolveSecurityRemoteIdentity`).
  - `po-human-approval.mjs authorize-critical` receives `--subject <scratch-file>` matching
    `--subject-sha256` and explicitly discloses `baseRef`, `mergeMethod`, `deleteRemoteBranch`,
    `repositoryFingerprint`, and that no local checkout switch occurs before asking for the
    passphrase.
  - `pipeline-state.mjs approve-push` persists the verified `prMerge` binding on the private
    `pushApproval` record (both in `signature` mode and when committed `gates.push_approval` is
    `chat`).
  - `push-init.mjs --target` emits an additive `prMergeCommand` hint when `project/pipeline.json`
    sets `branchModel: "pr-flow"`.

### 2. Standalone PR-Merge authorization for already-pushed PRs

- For pull requests whose branch was pushed earlier without `--pr-merge`, provide a standalone
  PO-signed request (`schema: "pipeline.pr-merge-request.v1"`, `kind: "pr-merge"`), prepared by
  `scripts/pr-merge-executor.mjs prepare` under `scratch/pr-merge-request-<intentSha256>.json` and
  signed through `po-human-approval.mjs sign-intent --request <file>`.
- Standalone proofs are single-use: `execute` atomically claims a `wx` consumption marker at
  `<gitCommonDir>/agent-pipeline/critical-approvals/consumed/<proofSha256>.json` (`kind: "pr-merge"`)
  before invoking `gh pr merge`, refusing replay with `PR-MERGE-PROOF-REPLAY`.

### 3. Closed `scripts/pr-merge-executor.mjs` (`prepare` / `execute`)

- Raw `gh pr merge`, REST `/pulls/*/merge`, and GraphQL `mergePullRequest`/`enablePullRequestAutoMerge`
  remain unconditionally refused in `lib/gh-cmd.mjs` (`DELIVERY-UNSUPPORTED-PLATFORM-MERGE`) and are
  never overridable by agents.
- Only `plugins/pipeline-core/scripts/pr-merge-executor.mjs` (admitted in `lib/guard/command-catalogue.mjs`
  with an exact closed argv grammar, `execute` ready-session-only) may merge a PR, enforcing fail-closed
  checks in strict order:
  1. Physical repository root (`realpathSync`) and matching Git remote `repositoryFingerprint` +
     GitHub coordinates (`PR-MERGE-REMOTE-NOT-GITHUB` otherwise).
  2. Complete local close (`PUSH-FEATURE-CLOSE-INCOMPLETE`), fresh green Verify evidence
     (`PR-MERGE-VERIFY-NOT-GREEN`), fresh green Security evidence when security gate is active
     (`PR-MERGE-SECURITY-NOT-GREEN`), and Critic-bound Verify or sealed `mini` close
     (`PR-MERGE-CRITIC-NOT-BOUND`) for the exact candidate commit.
  3. Valid PO authorization via either combined `authorizeRecordedPrMerge` (signature or committed
     chat mode) or standalone signed `pipeline.pr-merge-request.v1` with single-use consumption.
  4. Live `gh pr view` preflight (`classifyPrReadiness`): same-repository non-fork
     (`PR-MERGE-FORK-REFUSED` / `PR-MERGE-REPO-MISMATCH`), `OPEN` (or idempotent `already-merged`),
     non-draft (`PR-MERGE-DRAFT`), exact `headRefName === headRef`, exact
     `headRefOid === candidateCommit`, exact `baseRefName === baseRef`, no merge conflict
     (`PR-MERGE-CONFLICT`), no failing/pending checks (`PR-MERGE-CHECKS-FAILED` /
     `PR-MERGE-CHECKS-PENDING`), and not policy-blocked (`PR-MERGE-POLICY-BLOCKED`).
  5. Exact fixed merge argv: `gh pr merge <N> --<mergeMethod> --match-head-commit <candidateCommit>`
     — never `--admin`, never `--auto`, never `--delete-branch`, and zero local `git checkout` /
     `git switch` / `git pull`.
  6. Optional remote-only branch deletion via `gh api -X DELETE repos/<owner>/<repo>/git/refs/heads/<branch>`
     (treating HTTP 422 "Reference does not exist" as already deleted), keeping local working trees
     and open editor/IDE locks untouched and emitting a `localSyncHint`.
  7. Post-merge `gh pr view` readback + hash-chained `recordPrMergeReadback` in
     `<gitCommonDir>/agent-pipeline/publication-readback/records.jsonl` + best-effort
     `rebuildRunAuditManifestsAfterPush`.

### 4. Read-only search exemption and non-push `DELIVERY-*` HGO routing

- In `hooks/guard-push.mjs`, when `classifyGhCommand(cmd)` returns `DELIVERY-GH-UNCLASSIFIED` and
  `provenReadOnlySearch(cmd, projectDir)` proves every segment is an admitted read-only search
  (`rg|grep|head|tail`), exit 0. Explicit `DELIVERY-*` refusals (including compound commands such
  as `rg -n "gh pr" docs/ && gh pr merge 12`) remain refused with their specific code
  (`DELIVERY-UNSUPPORTED-PLATFORM-MERGE`).
- In `lib/human-guard-override-c34-3-core.mjs`, non-push `DELIVERY-UNSUPPORTED-PLATFORM-MERGE`
  refusals return `HGO-PR-MERGE-EXECUTOR-REQUIRED` and sibling non-push `DELIVERY-*` refusals
  return `HGO-DELIVERY-GH-REFUSED`, never falling through to `publication-executor.mjs`.

## Consequences

- **Positive:** `pr-flow` projects complete feature delivery end-to-end (push → PR create → atomic
  merge → remote-only branch cleanup → readback) with zero extra PO signatures and zero local
  checkout disruption on Windows/IDE hosts.
- **Security preserved:** TOCTOU protection via `--match-head-commit <candidateCommit>`, strict
  same-repo non-fork binding, remote fingerprint verification, single-use standalone proofs, and
  continued hard block on raw `gh pr merge` / REST / GraphQL merge mutations.
- **Scope boundary:** `pr-merge-executor.mjs` targets GitHub (`gh`); GitLab (`glab`) MR merges
  remain out of scope for 0.7.0.
