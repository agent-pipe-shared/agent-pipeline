# PC Transfer Handover — Candidate 65 to Claude Code (2026-11-23)

This handover closes the Antigravity WSL sitting on branch `feat/sprint-alfred`
after **Candidate 65 (`198264f35`)** and prepares a clean feature-branch
checkpoint push to `origin` (`refs/heads/feat/sprint-alfred` only — **never**
`main`) so the PO can seamlessly continue final `0.7.0` release qualification on
another PC using **Claude Code**.

Read `docs/state.md` first (the sole open/next authority), then this transfer
sheet.

---

## 1. Verified Baseline at Transfer

| Check / Surface | Result | Commit / Scope |
|---|---|---|
| **Branch & code baseline** | `feat/sprint-alfred` · C65 code `198264f35` · docs `b7ff07ea1` | `0` open `sprint: alfred` backlog items |
| **Full Verify (clean candidate, zero reuse)** | **100 % GREEN (`1,239 / 1,239`, `0` red, `exit 0`, `2,270 s`)** | `b7ff07ea1` (`scripts/full-verify.mjs`, isolated clone + private home auto-removed, `0` leaked fixtures) |
| **Security Scan (`security-scan.mjs --root . --remote origin`)** | **CLEAN (`exit 0`, `0` findings)** | Re-run on final checkpoint commit (`gitleaks`, `semgrep`, `license-check`; `osv-scanner`/`trivy` N/A) |
| **Post-Sitting Checks (`post-sitting-checks.mjs`)** | **`10 / 10` GREEN** | `1,237` registered suites, `doc-contracts-test` `76/76`, `consumer-safe-paths-test` `9/9`, `doc-contracts` (`3,922` Markdown files) |
| **Architecture Release Numbers (`arch-release-numbers.mjs`)** | **`0 / 0`** | `0` non-test files `> 1,000` lines, `0 / 0` boundary exceptions, `0` upward edges, `0` cycles, `0` unowned, `10 / 10` fitness modules |
| **Privacy Gate (`check-private-identifiers.mjs`)** | **`ok: true` (`0` findings)** | Verified on final checkpoint commit |
| **Manifest & Close-Pre Ritual Extensions** | **ALL GREEN** | `validate-manifest.mjs`, `check-claude-md-lines.mjs` (`56 / 200`), `check-spec-retention.mjs`, `check-close-security-completeness.mjs` |
| **Reader-Review Doc Snapshot (`check-doc-reader-binding.mjs --snapshot`)** | **`exit 0` (`16` user-facing docs)** | Snapshot baseline ready for `T7` two-stage reader review |
| **Plugin Manifest Stamp Notice** | `plugins/pipeline-core/.claude-plugin/plugin.json` currently reads `0.7.0+claude.20261123130819.9fc580a` | Pre-C62 dev stamp; keep local marketplace synced from `plugins/pipeline-core/` and freeze cleanly to `0.7.0` at release freeze |

Note on the earlier C65 Full Verify (`1,238 / 1,239`): the sole red suite
(`codex-onboarding-capabilities-tests`) was a transient parallel-load flake
(`33 / 33` PASS in 1.3 s directly, `1 / 1` GREEN in 2 s via `rerun-reds.mjs` in
the identical isolated clone env) and passed cleanly in the fresh `c65b`
candidate Full Verify (`1,239 / 1,239`, `0` red).

---

## 2. Git vs. Non-Git / Machine-Local Files (Transfer Audit)

Do **not** copy private keys, local machine files, or ignored runtime caches
into Git. Every durable governance and lifecycle artifact is already tracked on
`feat/sprint-alfred`.

### A. Tracked in Git (transfer automatically via `git pull`)

- **Lifecycle & authority twins:** `project/pipeline-state.json` (active feature
  `sprint-alfred-epic`, phase `implementation`, `planApproved: true`,
  `continuityRevision: 35`), `project/pipeline.json` + `.claude/pipeline.json`,
  `project/pipeline.yaml` + `.claude/pipeline.yaml`,
  `project/guard-config.json` + `.claude/guard-config.json`,
  `project/guard-override.log.jsonl` + `.claude/guard-override.log.jsonl`.
- **User-owned routing & gates:** `pipeline.user.yaml` (already set to
  `agent_runtime: "claude-code"`, `gates.push_approval: "signature"`,
  `roles.po.display_label: "Human"`, V3 duties for `claude`, `codex`, and
  `antigravity`).
- **Security & signing anchors:** `project/critical-human-proof.json` (public
  trust anchor configuration), `project/push-threat-model.md`,
  `project/architecture-decisions.compiled.json`,
  `project/model-role-approved-policy.v1.json`, `.claude/settings.json`.
- **Deliverables & documentation:** `plugins/pipeline-core/**`, `harness/**`,
  `scripts/**`, `architecture/map/**`, `docs/state.md`, `CHANGELOG.md`,
  `specs/sprint-alfred-epic/**`, `backlog/**`.

### B. Non-Git / Machine-Local Files (must exist or be set up on the target PC)

| Item | Location | Action on Target PC (Claude Code) |
|---|---|---|
| **External PO Ed25519 Key Directory** | Outside the checkout (e.g. PO's private key dir + `trust-policy.json`) | Must already exist on the target PC (transferred via PO's secure out-of-band channel, never Git). Register once if missing: `node "<pluginRoot>/scripts/po-human-approval.mjs" set-po-key-directory --directory "<key-dir>"`. |
| **Machine-Local Config** | `~/.agent-pipeline/machine.json` | Machine-specific (never copy raw paths from another host). Set once per machine if absent: `po-human-approval.mjs set-operator-label --label Human` (PO terminal) and `set-po-key-directory` above. Push transport (`origin`) is remembered automatically on first `push-init`. |
| **Local Marketplace Mirror & Installed Claude Plugin** | `<local-marketplace>/plugins/pipeline-core/` and Claude user plugin cache | After `git pull`, mirror `plugins/pipeline-core/` into the local marketplace directory, then run `claude plugin marketplace update agent-pipeline-local` and `claude plugin update pipeline-core@agent-pipeline-local --scope user`. |
| **Managed Git Hooks** | `.git/hooks/` (local Git common dir) | Refresh after pull if bootstrap or `push-init` flags stale hook snapshots (`clone-hook-readiness --apply`). |
| **Git-Ignored Evidence Snapshots** | `evidence/verify-latest.json`, `evidence/security-latest.json`, `scratch/verify-records/` | Regenerated locally on the target PC during final `0.7.0` release verification; not transferred via Git. |
| **Git-Ignored Local Runtime State** | `specs/sprint-alfred-epic/slice-queue.json`, `.claude/settings.local.json`, `.claude/.usage-*.json`, `.claude/.stop-suggest-*.json`, `.claude/.main-session-model-identity-*.json`, `project/resume-hint.json`, `/scratch/` | Session/machine-local only (PO decision 2026-10-17 for `slice-queue.json`). Not needed on the target PC to run `0.7.0` release qualification. |
| **Required Local CLI Tools** | `PATH` on target PC | `node` (v24+), `git`, `openssl` (on PO signing terminal `PATH`), `gitleaks`, `semgrep`, `osv-scanner` (optional), `trivy` (optional). |

---

## 3. Target-PC Re-Entry Steps (Claude Code)

1. Pull the pushed feature branch on the target PC (verify actual remote OID
   from `git log -1` — never assume transfer from this document):
   ```bash
   git fetch origin
   git checkout feat/sprint-alfred
   git pull --ff-only origin feat/sprint-alfred
   ```
2. Mirror the updated plugin into the local marketplace and update Claude Code's
   installed `pipeline-core` plugin:
   ```bash
   rsync -a --delete ./plugins/pipeline-core/ "<local-marketplace>/plugins/pipeline-core/"
   claude plugin marketplace update agent-pipeline-local
   claude plugin update pipeline-core@agent-pipeline-local --scope user
   ```
3. Confirm PO key directory and operator label exist on the target PC (if this
   is a fresh machine for signing), then start a fresh **Claude Code** session
   in the repository root and run `/pipeline-core:pipeline-start`.
4. Confirm `pipeline.user.yaml` already selects `agent_runtime: "claude-code"`
   (no `runner-switch.mjs` needed unless you also want to update runner hooks).
   If bootstrap reports stale `.git/hooks/`, apply the returned hook-refresh
   remedy once.

---

## 4. Remaining `0.7.0` Release Qualification Sequence

All Sprint Alfred implementation packages and backlog items (`0` open
`sprint: alfred` items) are complete and proven green at `1,239 / 1,239`. Next
steps in Claude Code on the target PC:

1. **`T7` Fresh Two-Stage Reader Review:** Run `reader-review` over the `16`
   user-facing documentation files (use `check-doc-reader-binding.mjs` to bind
   `record.json` to the committed docset; resolve any reader findings).
2. **Release Manifest & Doc Freeze (`0.7.0`):**
   - Freeze `plugins/pipeline-core/.claude-plugin/plugin.json` (and any synced
     version references) to clean SemVer `0.7.0` (replacing the dev stamp
     `0.7.0+claude.20261123130819.9fc580a`).
   - Finalize `CHANGELOG.md` (`[0.7.0]` release date), `docs/state.md`, and
     release notes (`specs/sprint-alfred-epic/plans/release-notes-0.7.0-draft.md`).
   - Run `check-doc-reconciliation.mjs` against the final release candidate and
     record any required `docs/doc-reconciliation.md` entries.
3. **Final Candidate-Bound Qualification:**
   - Run `scripts/full-verify.mjs` (or candidate `harness/scripts/verify.mjs`)
     on the frozen candidate (`1,239 / 1,239` GREEN).
   - Run `security-scan.mjs --root . --remote origin` (`CLEAN`) +
     `post-sitting-checks.mjs` (`10 / 10`) + `arch-release-numbers.mjs` (`0 / 0`)
     + `check-private-identifiers.mjs --root .` (`ok: true`) + all three
     `close.pre` ritual checks (`check-claude-md-lines.mjs`,
     `check-spec-retention.mjs`, `check-close-security-completeness.mjs`).
4. **Critic / `ADR-0110` Disposition & Close:**
   - Resolve Critic coverage or explicit PO `ADR-0110` disposition.
   - Complete `GS-16 / GS-17` gate-change close acknowledgement, feature close,
     and signed PO acceptance & promotion to `main` / tag `v0.7.0`.

---

## 5. Standing PO Working Rules Carried Forward

- **Language (`ADR-0011`):** German in chat with the PO; English in all tracked
  files, plans, ADRs, tests, and commits.
- **Privacy gate:** Zero private project names, usernames, or local drive paths
  in tracked files or commits (`check-private-identifiers.mjs` must stay
  `ok: true`).
- **Model tiers:** Critics remain strictly isolated and pinned to `opus` on
  Claude Code and `pro` on Antigravity (never downgraded).
- **Protected-path edits:** Any plugin/harness change goes through a scratch
  clone + patch + PO commit, leaving zero throwaway clones behind (C62 rule).
- **Feature-branch checkpoint push rule:** This transfer pushes **only** to
  `refs/heads/feat/sprint-alfred` via `push-prepare.mjs --checkpoint` (signed
  in `signature` mode; no `main` push, no tag, no release claim).
