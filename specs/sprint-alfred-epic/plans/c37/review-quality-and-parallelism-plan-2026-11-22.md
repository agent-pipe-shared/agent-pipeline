# Candidate 37 Architecture & Enforcement Plan: Cross-Runner Review Quality Parity, Enforced Parallelism, and Mechanical Diff-Only Delta Gates

- **Date:** 2026-11-22
- **Status:** Enforcement architecture specified — ready for Candidate 37 clone-slice execution by the incoming runner
- **Hard PO Mandate (2026-11-22):** **Prompt instructions, skill prose, and model memory are insufficient — models forget them under load.** Every rule below MUST be wired into the **executable enforcement layer** (`guard-dispatch`, `stop-fanout`, `prepare-dispatch`, `critic-split`, `session-critic-finalizer`, `design-review-receipt`, `check-doc-reader-binding`, `agy-central-snapshot`) so Antigravity, Codex, and Claude Code are mechanically bound to the same behavior.

---

## 1. Non-Negotiable Invariants

1. **Mechanical enforcement over prose:** No slice in Candidate 37 is complete if a forgetful Elephant, Goldfish, Design Reviewer, Code Critic, or Reader can bypass it by ignoring prompt wording. Every invariant carries a deterministic pre-dispatch gate (`PreToolUse` / `prepare-dispatch` / `Stop` hook) and/or a deterministic post-return gate (`session-critic-finalizer`, `design-review-receipt`, `check-doc-reader-binding`).
2. **Strict Critic sandbox isolation and independence:** Critics MUST continue to run in a read-only / sandboxed boundary (`commandExecutionPolicy: sandbox` on Antigravity, read-only session/sandbox boundary on Claude and Codex) with zero access to chat history, Elephant prose, implementor justifications, or unreferenced external data (`CRITIC-FAIL-CLOSED`).
3. **Windows host overhead is accepted as-is (out of scope):** Native Windows continues to be supported and tested regularly; filesystem/process startup overhead on Windows is not a Candidate 37 target.

---

## 2. Empirical Baseline (Greenfield Round 7 Forensics)

| Dimension (Greenfield Round 7) | Antigravity | Codex | Claude Code |
|---|---:|---:|---:|
| **Pure delivery active time (excl. PO wait & post-eval)** | `131.0 min` | `354.9 min` | `473.1 min` |
| **Production files / LOC (`max file LOC`)** | `15` / `5,407` (`980`) | `10` / `1,158` (`484`) | `46` / `7,857` (`545`) |
| **Test files / LOC / `test()` blocks** | `5` / `3,065` / **`36`** | `11` / `1,318` / **`79`** | `25` / `6,153` / **`412`** |
| **Design Review (`readiness-reviewer`) rounds** | `1` (`0` blocking) | `2` (`3 -> 0` blocking) | `3` (`2 -> 1 question-as-blocker -> 0`) |
| **Code Critic Round 1 split & model** | **1 unsplit Critic** on `gemini-4-hydrogen` (**Flash!**, capped at **`31` calls**) | **2 parallel shards** (`group-1` + `shared`) | **5 parallel shards** on `claude-opus-5-5` (`239` calls total) |
| **Code Critic Round 1 findings** | **`4`** (`2 high, 2 medium`) | **`19`** (`12 high, 7 medium`) | **`43`** (`12 high, 31 medium`) |
| **Code Critic total rounds & wall time** | `2` rounds (`25 min`, 3 parallel fixers) | **`4` rounds (`167 min`**, 1 serial worker `Kepler`) | **`4` waves (`245 min`**, `10` Opus Critics + `6` serial Opus `goldfish-deep` fixers) |
| **Cumulative lineage findings across rounds** | `4 -> 4 (fixed)` | `19 -> 20 -> 18 -> 13` *(new findings in delta!)* | `43 -> 45 -> 36` *(new findings in delta!)* |

---

## 3. Why Current Enforcement Allowed Both Failure Modes (Code Audit on Candidate 36)

1. **`agy-central-snapshot.mjs:504,541`** rewrites `agents/critic.md` (`model: sonnet`) to `model: flash` -> Antigravity Critics (dispatched without `Model`) run on `gemini-4-hydrogen` (Flash) instead of `pro` (`carbon`/`argon`).
2. **`templates/prompts/critic-review.md:203` + `critic-briefing-build.mjs:230-251` (`renderEnvelope`)** hardcode `≤30 tool uses` on Antigravity (vs dynamic `≤85` on Claude/Codex) and drop `Review ordinal` / `Re-critic`.
3. **`critic-split.mjs:289`** returns `null` whenever `remaining.length <= 18`, even for `8,472` LOC across 5 modules -> Antigravity's Round 1 ran unsplit.
4. **`critic-split.mjs:228-254,306` (`pathLines`)** weighs Delta rounds (`ordinal >= 2`) by **whole candidate blob lines** instead of changed diff lines (`git diff --numstat`) -> 3-line fixes across 25–41 files trigger 3–5 fresh full-shard Critics.
5. **`session-critic-finalizer.mjs` + `critic-review-lineage.mjs`** enforce hunk/path delta confinement only on `RELEASE_CRITIC_REVIEW_SCOPE_SCHEMA` (`releaseFindingCode`, lines 99–119), **not** on ordinary session FeatureV2 delta rounds, and pass **zero** structural target coordinates (`{id, path, line, criterionId}`) to Delta Critics -> Round-2/3 Critics open brand-new findings outside the correction diff.
6. **`fanout-governor.mjs:103,109`** defaults `mode: "shadow"` (so `stop-fanout.mjs` never blocks serial single-slice turns!) and sets `tierCaps: { critic: 1, deep: 2 }`, while `prepare-dispatch.mjs` & `guard-dispatch.mjs` allow Elephants to dispatch serial `goldfish-deep` chains or single multi-module fixers instead of parallel module-scoped `goldfish-implementor` waves (`ADR-0114`).
7. **`design-review-receipt.mjs` / `design-review-report-sections.mjs`** admit `DESIGN-QUESTION-*` IDs under `Blocking findings:` and accept hand-written readiness prompts without diff-hunk confinement on delta rounds; **`check-doc-reader-binding.mjs`** requires a full two-stage whole-docset review in Round 2 even when Round 1 only changed a few lines.

---

## 4. Candidate 37 Hard Enforcement Specification (5 Slices, Cross-Runner)

Every slice specifies **(a) Pre-Dispatch Hook/CLI Enforcement** and **(b) Post-Return Receipt/Finalizer Enforcement** across **Antigravity, Codex, and Claude Code**.

### Slice 1 (`C37-ENFORCE-AGY-PARITY`) — Mechanical Critic Model, Budget & Test-Floor Parity
- **Runner-View & Guard Enforcement (`agy-central-snapshot.mjs` + `guard-dispatch.mjs` + `agy-native-goldfish.mjs`):**
  - Introduce role-aware agent model mapping in `transformAgyRunnerAgent`: `agents/critic.md` and `agents/consult-advisor.md` rewrite `model:` to **`pro`** (never `flash`), keeping `commandExecutionPolicy: sandbox` pinned.
  - In `agy-native-goldfish` / `guard-dispatch-budget` child launch check: if an authenticated `critic` child reports a Flash/Hydrogen `modelName` when the project's review route selects Pro/Carbon/Argon, refuse with typed `AGY-CRITIC-TIER-DOWNGRADE` (repair: run `install-agy.mjs --refresh` and omit `Model` on `invoke_subagent`).
- **Stamped Envelope Budget & Delta Metadata (`critic-briefing-build.mjs` + `guard-dispatch-core.mjs`):**
  - Replace hardcoded `≤30 tool uses` in `AGY-CRITIC-PROMPT-ENVELOPE` with `{{TOOL_BUDGET}}` (`≤${criticToolBudget(paths.length)} tool uses`, up to `85` calls) plus `review-ordinal: {{REVIEW_ORDINAL}}` and `re-critic: {{RECRITIC_RANGE}}` on delta rounds.
  - Stamp the Antigravity Critic envelope with the Critic briefing generator digest and enforce it in `antigravity-native-dispatch-prepare.mjs` / `guard-dispatch.mjs` (`AGY-CRITIC-ENVELOPE-UNSTAMPED`) so hand-built 30-call envelopes are rejected on every run.
- **Mechanical Test-Assertion Floor (`dispatch-briefing.mjs` + `goldfish-host-commit-recover.mjs` / `agy-native-integrate.mjs`):**
  - Require `pipeline.dispatch-briefing-package.v1` on `goldfish-implementor` slices targeting user-facing `AC-*` items to bind at least one test path in `paths` or `check` (`DBG-AC-TEST-REQUIRED`), preventing test-light multi-feature bundles.

### Slice 2 (`C37-ENFORCE-PARALLEL-FULL-SPLIT`) — Deterministic Line-Weight Module Splitting & Parallel Wave Gate
- **`critic-split.mjs` + `session-critic-finalizer.mjs` (All 3 Runners):**
  - Update `buildCriticSplit` for Full Round 1 (`ordinal === null`): remove the early `if (remaining.length <= SPLIT_MAX_CHANGED_FILES) return null;` bypass when **total reviewable candidate lines exceed `SPLIT_MAX_PART_LINES` (`3,000` LOC)** and `>= 2` architecture modules (or directories) own changed paths. Lower `SPLIT_HEAVY_PART_FILES` from `12` to `3` when `lines > 3,000`.
  - Because `session-critic-finalizer.mjs admit` and `finalize` recompute `criticSplitDigest(buildCriticSplit(...))` identically on Antigravity, Codex, and Claude, **any unsplit Critic attempt on a `> 3,000`-LOC multi-module feature is mechanically refused (`SCF-SPLIT-REQUIRED`)**.
- **Enforced Parallel Fan-Out (`fanout-governor.mjs` + `stop-fanout.mjs` + `guard-dispatch.mjs` Across All 3 Runners):**
  - Switch `DEFAULT_FANOUT_CONFIG.mode` from `"shadow"` to **`"enforce"`** (retaining Rule-9 `MAX_CONSECUTIVE_BLOCKS = 3` fail-open loop safety and PO/Elephant explicit timed pause with mandatory reason).
  - Raise `DEFAULT_FANOUT_CONFIG.tierCaps.critic` from `1` to **`6`** (`maxTarget`) so split Critic shards are required to launch in **one parallel wave**, never 1-by-1 across turns!
  - Wire `stop-fanout` / PreToolUse sibling wave check across Claude (`hooks.json`), Codex (`codex-hooks.json`), and Antigravity (`plugin.json` hooks): if an admitted split packet has `K >= 2` unlaunched shards (or `slice-queue` has `>= 2` ready disjoint slices) and the orchestrator attempts to end the turn or call `wait_agent` / `manage_task` after launching only `1` shard while slots remain free, block with `FANOUT-WAVE-INCOMPLETE` naming the remaining ready shard/slice briefings to launch in parallel first!

### Slice 3 (`C37-ENFORCE-SURGICAL-CRITIC-DELTA`) — Diff-Numstat Sizing, Prose-Free Target Coordinates & Output Hunk Confinement
- **1. Pre-Dispatch Split Sizing Gate (`critic-split.mjs`):**
  - When `result.coordinatorOnly?.courseAdmission?.round >= 2` (`mode === "delta"`), replace whole-blob `pathLines(root, candidate, reviewable)` with **`diffChangedLines(root, base, candidate, reviewable)`** (`git diff --numstat`: `added + deleted` lines per file), and count "micro-touch" files (`added + deleted <= 25` lines) at `0.25` file-equivalents toward `SPLIT_MAX_CHANGED_FILES`.
  - Consequence: A 25–41-file / 150-line correction diff stays **1 fast Delta Critic** (or 2 parallel shards if `diffLines > 3,000`), mechanically preventing 3–5 full-shard re-splits on all three runners.
- **2. Pre-Dispatch Sandbox-Safe Target Manifest (`prepare-dispatch.mjs critic` + `session-critic-finalizer.mjs admit`):**
  - On `round >= 2`, `prepare-dispatch.mjs critic` deterministically extracts `scratch/critic-briefing/<range>/delta-targets.json` (`schema: "pipeline.critic-delta-targets.v1"`) from the parent lineage record containing **strictly structural, prose-free coordinates**:
    `{ parentPacketId, round, targets: [{ id, severity, path, lineStart, lineEnd, criterionId }], diffHunks: [{ path, newStart, newLines }] }`.
  - **Zero** finding prose, **zero** Elephant rationale, **zero** implementor text — 100 % compliant with Critic sandbox and anti-contamination rules!
  - `session-critic-finalizer.mjs admit` binds `deltaTargetsSha256` and refuses (`SCF-DELTA-TARGETS-MISSING`) any delta briefing without it on Claude, Codex, and Antigravity.
- **3. Post-Return Verdict & Hunk-Confinement Gate (`session-critic-finalizer.mjs finalize` + `critic-review-lineage.mjs`):**
  - Extend the verdict validator (`critic-verdict.schema.json` / `critic-session-result.mjs`) on delta rounds (`round >= 2`, `impactAmbiguous === false`):
    - **Mandatory per-target disposition:** Every `id` in `delta-targets.json` MUST appear in `targetDispositions: [{ id, status: "resolved" | "still-open", evidence }]`; missing targets fail finalization (`SCF-DELTA-TARGET-UNANSWERED`).
    - **Mechanical out-of-hunk rejection (`CRL-DELTA-FINDING-OUTSIDE-HUNKS`):** Any *newly opened* finding in `findings[]` on a delta round MUST cite a `file:line` inside `diffHunks` (plus `±15` context lines) or a declared `directConsequencePaths` contract call site. Findings outside the changed hunks are **mechanically stripped and recorded in `quarantinedOutOfScopeCount`** — they **cannot** fail the delta round, open new lineage blockers, or trigger a Round 3/4 re-hunt on any runner!

### Slice 4 (`C37-ENFORCE-PARALLEL-FIXERS`) — Hard Gate Against Serial `goldfish-deep` & Multi-Module Fixer Monoliths
- **`prepare-dispatch.mjs goldfish` + `guard-dispatch.mjs` (All 3 Runners):**
  - When preparing or dispatching a Goldfish while open Critic findings exist across `M >= 2` disjoint architecture modules (`ADR-0114` module ownership map):
    - **Refuse (`PREP-CORRECTION-CROSS-MODULE-MONOLITH` / `DBG-CORRECTION-CROSS-MODULE-MONOLITH`)** any single Goldfish package whose `paths` span `>= 2` disjoint architecture modules unless `crossModuleContractChange: true` names a shared interface file in `paths`! Repair prints the exact per-module split packages to run in parallel.
    - **Refuse (`PREP-CORRECTION-DEEP-UNJUSTIFIED` / `DBG-CORRECTION-DEEP-UNJUSTIFIED`)** `agentType: "goldfish-deep"` on a single-module Critic-fix slice unless `effortEscalation: "MP-05"` is explicitly set for an architectural redesign (defaulting all standard Critic fixes to parallel `goldfish-implementor` across Claude, Codex, and Antigravity!).
- **Codex Polling Guard (`codex-native-dispatch-prepare.mjs` + `guard-codex-tool`):**
  - Stamp `recommendedWaitTimeoutMs: 240000` in `prepare-dispatch.mjs` Codex `next` output AND in `guard-codex-tool` (`PreToolUse` on `wait_agent`): refuse `wait_agent` calls with `timeout_ms < 120000` (`CODEX-WAIT-TIMEOUT-TOO-SHORT`, repair: pass `timeout_ms: 240000` and launch all ready parallel workers before waiting!).

### Slice 5 (`C37-ENFORCE-DESIGN-AND-READER-DELTA`) — Mechanical Diff-Only Gates in Design Review & Final Reader Review
- **Design Review Enforcement (`prepare-dispatch.mjs design-review` + `guard-dispatch.mjs` + `design-review-receipt.mjs`):**
  - **Add `prepare-dispatch.mjs design-review`** producing a generator-stamped `readiness-reviewer` briefing (enforced in `guard-dispatch.mjs` on Claude, Codex, and Antigravity via `DBG-DESIGN-REVIEW-NOT-GENERATED`):
    - Round 1 (`initial`): binds full PRD + Spec + companions.
    - Round 2–3 (`--previous <receipt>`): mechanically computes `scratch/design-review/delta-r<N>.diff` against the exact Git/blob digests bound in `--previous`, and hands the fresh sandboxed `readiness-reviewer` **only** `--previous`'s `openFindingIds` + `delta-r<N>.diff` + touched sections!
  - **Receipt Gate (`design-review-receipt.mjs` + `lib/design-review-receipt.mjs`):**
    - **Refuse `DRR-QUESTION-NOT-BLOCKING`** if any ID in `--open-finding` or under `Blocking findings:` matches `/^(?:DESIGN-)?QUESTION[-_]/iu`.
    - **Refuse `DRR-DELTA-FINDING-OUTSIDE-DIFF`** on `kind: "delta"` if a newly minted blocking finding cites a file whose `sha256` in `sources` equals its `sha256` in `previousReceipt.sources`!
- **Final Documentation Review Enforcement (`check-doc-reader-binding.mjs` + `prepare-dispatch.mjs reader-review`):**
  - Extend `check-doc-reader-binding.mjs` with `--delta-snapshot --previous-round <r1>`: computes exact changed files & diff hunks across the 16-file docset.
  - When `changedFiles.length <= 6` and no document heading hierarchy was reordered, `check-doc-reader-binding.mjs` admits a **single-stage delta closure (`delta/<r2>.md` + `disposition/<r2>.json`)** instead of two sequential whole-corpus reader subagents, **refuses (`RDB-DELTA-UNCHANGED-DOC`)** new findings on byte-identical documents, and still seals the full 16-file `docsetSha256` in `record.json`.

---

## 5. Cross-Runner Enforcement Matrix (Zero Reliance on Memory)

| Rule | Antigravity Enforcement | Codex Enforcement | Claude Code Enforcement |
|---|---|---|---|
| **Critic runs on Review/Pro tier in sandbox** | `agy-central-snapshot` (`model: pro`, `sandbox`) + `AGY-CRITIC-TIER-DOWNGRADE` | `codex-native-dispatch-prepare` + V3 duty route gate | `dispatch-model-enforcement` (`guard-dispatch`) |
| **Dynamic Critic tool budget (up to 85)** | Stamped `AGY-CRITIC-PROMPT-ENVELOPE` (`AGY-CRITIC-ENVELOPE-UNSTAMPED`) | Generated Critic briefing marker (`guard-dispatch`) | `critic-fill` pointer + Critic marker (`guard-dispatch`) |
| **Full Round-1 parallel module split (`>3k` LOC)** | `buildCriticSplit` + `SCF-SPLIT-REQUIRED` + `stop-fanout` (`enforce`) | `buildCriticSplit` + `SCF-SPLIT-REQUIRED` + `FANOUT-WAVE-INCOMPLETE` | `buildCriticSplit` + `SCF-SPLIT-REQUIRED` + `stop-fanout` (`enforce`) |
| **Code Critic Delta = Diff-Hunks + Target IDs only** | `--numstat` split + `SCF-DELTA-TARGETS-MISSING` + `CRL-DELTA-FINDING-OUTSIDE-HUNKS` | `--numstat` split + `SCF-DELTA-TARGETS-MISSING` + `CRL-DELTA-FINDING-OUTSIDE-HUNKS` | `--numstat` split + `SCF-DELTA-TARGETS-MISSING` + `CRL-DELTA-FINDING-OUTSIDE-HUNKS` |
| **Parallel module fixers (no serial `deep` / `Kepler`)** | `DBG-CORRECTION-CROSS-MODULE-MONOLITH` + `DBG-CORRECTION-DEEP-UNJUSTIFIED` | Same in `prepare-dispatch` / `guard-dispatch` + `CODEX-WAIT-TIMEOUT-TOO-SHORT` | Same in `prepare-dispatch` / `guard-dispatch` + `stop-fanout` (`enforce`) |
| **Design Review Delta = Diff + Open Blockers only** | `DBG-DESIGN-REVIEW-NOT-GENERATED` + `DRR-QUESTION-NOT-BLOCKING` + `DRR-DELTA-FINDING-OUTSIDE-DIFF` | Same (`prepare-dispatch` + `guard-dispatch` + `design-review-receipt`) | Same (`prepare-dispatch` + `guard-dispatch` + `design-review-receipt`) |
| **Reader Review Round 2 = Bounded Diff Verification** | `check-doc-reader-binding --delta-snapshot` + `RDB-DELTA-UNCHANGED-DOC` | Same (`check-doc-reader-binding`) | Same (`check-doc-reader-binding`) |

---

## 6. Pre-Edit Contract Traps & Build Sequence for the Next Runner

Build in a scratch clone (`mkclone.mjs`) in this exact dependency order, keeping every non-test file `<= 1,000` lines (`0 / 0` boundary exceptions!):
1. **Slice 1 (`C37-ENFORCE-AGY-PARITY`):** Update `agy-central-snapshot.mjs`, `critic-review.md` (+ vendored plugin copy + `codex-isolated-critic-protected-preimage.v1.json`), `critic-briefing-build.mjs`, and `antigravity-global-refresh-recovers-and-installs-a-runner-view.test.mjs`.
2. **Slice 2 (`C37-ENFORCE-PARALLEL-FULL-SPLIT`):** Update `critic-split.mjs`, `fanout-governor.mjs` (`mode: "enforce"`, `critic: 6`), `stop-fanout.mjs`, and verify `fanout-governor.test.mjs`, `stop-fanout.test.mjs`, and `critic-split.test.mjs`.
3. **Slice 3 (`C37-ENFORCE-SURGICAL-CRITIC-DELTA`):** Add `lib/critic-delta-targets.mjs` (new leaf module under 400 lines so `session-critic-finalizer.mjs` stays `< 1,000` lines!), wire into `prepare-dispatch.mjs`, `session-critic-finalizer.mjs`, and `critic-review-lineage.mjs`, and update `architecture/map/` + `boundary-policy` checks (`0` unowned paths!).
4. **Slice 4 (`C37-ENFORCE-PARALLEL-FIXERS`):** Add module-partition check in `lib/correction-wave-policy.mjs` -> wire into `prepare-dispatch.mjs`, `guard-dispatch.mjs`, and Codex `wait_agent` PreToolUse check.
5. **Slice 5 (`C37-ENFORCE-DESIGN-AND-READER-DELTA`):** Update `design-review-receipt.mjs`, `lib/design-review-receipt.mjs` (note kernel-import pin `U2-19`: keep `lib/design-review-receipt.mjs` importing ONLY `node:crypto` and `po-approval-proof.mjs`!), `prepare-dispatch.mjs`, `check-doc-reader-binding.mjs`, and `skills/reader-review/SKILL.md` (+ `policySha256` in `doc-reader-documentation-snapshot.mjs` + `refresh-derived-files.mjs`).
