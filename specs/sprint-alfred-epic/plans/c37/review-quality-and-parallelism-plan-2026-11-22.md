# Candidate 37 Plan Research: Review Quality Parity, High Parallelism, and Surgical Diff-Only Delta Reviews

- **Date:** 2026-11-22
- **Status:** Research complete — ready for Candidate 37 slice execution by the next runner session
- **Scope:** Design Review (`readiness-reviewer`), Code Critic (`critic`), Correction Goldfish fan-out, and Final Documentation Review (`reader-review`) across Antigravity, Codex, and Claude Code.

## 1. PO Framing and Non-Negotiable Principles

1. **Windows host overhead is accepted as-is (out of scope):** Native Windows support continues to be tested regularly; NTFS/process startup latency is not an optimization target right now.
2. **Critic sandbox isolation and independence are non-negotiable:** Critics MUST run in a strict read-only / sandboxed boundary with zero access to chat history, Elephant prose, implementor justifications, or external unreferenced data. Every optimization below preserves refs-only isolation (`CRITIC-FAIL-CLOSED`).
3. **Core optimization goal:** Achieve **high, uniform product and review quality across all three runners** (raising Antigravity's review depth to match Codex/Claude while keeping Codex/Claude's thoroughness) AND **cut end-to-end runtime dramatically** by:
   - maximizing **parallelism** (eliminating serial review and serial fixer queues), and
   - enforcing **one thorough parallel Full Review round followed strictly by small, diff-only Delta Reviews** of only what changed to resolve the Full Round's findings — across **Design Review**, **Code Critic**, and **Final/Reader Review**.

---

## 2. Empirical Evidence from Greenfield Round 7 (Code + Review Forensics)

Comparing the three completed greenfield round-7 repositories and their review transcripts revealed **both** halves of the asymmetry: Antigravity under-reviewed in Round 1, whereas Codex and Claude burned 3–4 hours in serial full-re-review and serial-fixer cascades.

| Dimension (Greenfield Round 7) | Antigravity | Codex | Claude Code |
|---|---:|---:|---:|
| **Pure delivery active time (excl. PO wait & post-eval)** | `131.0 min` | `354.9 min` | `473.1 min` |
| **Production files / LOC (`max file LOC`)** | `15` / `5,407` (`980`) | `10` / `1,158` (`484`) | `46` / `7,857` (`545`) |
| **Test files / LOC / `test()` blocks** | `5` / `3,065` / **`36`** | `11` / `1,318` / **`79`** | `25` / `6,153` / **`412`** |
| **Design Review (`readiness-reviewer`) rounds** | `1` (`0` blocking) | `2` (`3 -> 0` blocking) | `3` (`2 -> 1 question-as-blocker -> 0`) |
| **Code Critic Round 1 split & model** | **1 unsplit Critic** on `gemini-4-hydrogen` (**Flash tier!**, capped at **`31` calls**) | **2 parallel shards** (`group-1` + `shared`) | **5 parallel shards** on `claude-opus-5-5` (`239` calls total) |
| **Code Critic Round 1 findings** | **`4`** (`2 high, 2 medium`) | **`19`** (`12 high, 7 medium`) | **`43`** (`12 high, 31 medium`) |
| **Code Critic total rounds & wall time** | `2` rounds (`25 min`, 3 parallel fixers in 6 min) | **`4` rounds (`167 min`**, 1 reused serial worker `Kepler` over 150 min) | **`4` waves (`245 min`**, `10` Opus Critics + `6` serial Opus `goldfish-deep` fixers) |
| **Cumulative lineage findings across rounds** | `4 -> 4 (fixed)` | `19 -> 20 -> 18 -> 13` *(new findings opened in delta!)* | `43 -> 45 -> 36` *(new findings opened in delta!)* |

---

## 3. Seven Code-Verified Root Flaws in Current Pipeline Source (Candidate 36)

### A. Why Antigravity Reviewed Too Lightly in Round 1

1. **Flaw A1 — `agy-central-snapshot.mjs` rewrites `agents/critic.md` to `model: flash` (`gemini-4-hydrogen`):**
   - `plugins/pipeline-core/agents/critic.md:4` declares `model: sonnet` (the Claude review-tier default).
   - `plugins/pipeline-core/lib/agy-central-snapshot.mjs:504,541` (`transformAgyRunnerAgent`) maps `{ sonnet: 'flash', haiku: 'flash', opus: 'pro' }`.
   - Because Antigravity Critic dispatches omit `Model` on `invoke_subagent` (`antigravity-native-dispatch.md:51`), the Antigravity host falls back to the subagent file's rewritten frontmatter `model: flash`, running the Critic on **`gemini-4-hydrogen-tiered-high` (implementor Flash tier)** instead of `pro` (`gemini-4-carbon` / `argon`).
2. **Flaw A2 — Hardcoded `≤30 tool uses` and missing delta ordinal in `AGY-CRITIC-PROMPT-ENVELOPE`:**
   - `templates/prompts/critic-review.md:203` hardcodes `- **Tool budget (hard cap, first-class field):** ≤30 tool uses.` inside `AGY-CRITIC-PROMPT-ENVELOPE`, while `renderBody()` (`plugins/pipeline-core/lib/critic-briefing-build.mjs:158`) computes `≤${criticToolBudget(paths.length)} tool uses` (up to **85 calls**) for Claude and Codex.
   - An Antigravity Critic reviewing 20 files (`8,472` lines) hit the 30-call ceiling (`31` and `30` calls measured), leaving ~1 read per file after bootstrap, spec, and git inspection.
   - `renderEnvelope()` (`critic-briefing-build.mjs:230-251`) also omits `Review ordinal` and `Re-critic (MP-07)` lines on delta rounds.
3. **Flaw A3 — `buildCriticSplit` (`critic-split.mjs:289`) ignores line weight when `changedFiles <= 18`:**
   - `plugins/pipeline-core/lib/critic-split.mjs:289` returns `null` immediately when `remaining.length <= SPLIT_MAX_CHANGED_FILES` (`18`), BEFORE checking `SPLIT_MAX_PART_LINES` (`3,000` lines). And `splitPartOverloaded` (line 68) requires `files >= 12` before applying the 3,000-line cap.
   - When an implementation places `5,400–8,500` lines into `15–18` files across 5 architecture modules, Round 1 is **never split**: one Critic must read the entire application instead of running 3–5 fast parallel module Critics.

### B. Why Codex & Claude Re-Reviewed Whole Scopes and Ran Serially in Rounds 2–4

4. **Flaw B1 — Delta Code Critics weigh WHOLE candidate files (`pathLines`) instead of diff hunks (`git diff --numstat`), triggering multi-shard re-splits on small fixes:**
   - `plugins/pipeline-core/lib/critic-split.mjs:228-254,306` (`pathLines`) weighs every touched path by its **entire blob line count at `candidate`**, even on `Review ordinal >= 2`.
   - When Round-1 fixes touch 3 lines each across 25 or 41 files (`changedPaths: 25` on Codex, `41` on Claude), `buildCriticSplit` treats a 150-line correction diff as a `7,000+`-line multi-shard review and dispatches **3–5 fresh Opus/Codex Critics** over all 41 files.
5. **Flaw B2 — Delta Code Critics receive ZERO structural knowledge of which locations/criteria Round 1 flagged:**
   - While `ADR-0116` (`critic-briefing-build.mjs:161-163`) tells `ordinal >= 2` Critics in prose not to re-audit untouched cleared criteria, the Delta Critic receives **no machine-bound list of the open finding locations/anchors** from Round 1 (unlike `readiness-reviewer`, which receives open finding IDs).
   - Combined with Phase-1 negative-thesis priming (`"this code is riddled with bugs"`), fresh Round-2/3 shard Critics inevitably open *new* medium/high findings on surrounding code (`43 -> 45` on Claude, `19 -> 20` on Codex), causing 3–4 round cascades (`167–245 min`) and leaving unresolved lineage rows at feature close.
6. **Flaw B3 — Serial Correction Goldfish & Serial Polling Overhead:**
   - Despite `ADR-0114` admitting parallel module-scoped Correction Goldfish, Elephants on Claude defaulted to **serial `goldfish-deep` (Opus) dispatches** (`4` sequential runs = `115 min`) and on Codex reused **one single worker via `followup_task`** (`150 min`) while polling `wait_agent` `170` times (`~31 s` per poll).
7. **Flaw B4 — Design Review & Reader Review Delta Leakage:**
   - **Design Review (`design-review-receipt.mjs` + `readiness-reviewer.md`):** `design-review-receipt.mjs` accepted `--open-finding DESIGN-QUESTION-1` (`DRC-FINDINGS-SPLIT` checks section membership in the report text, allowing a reviewer/Elephant that misfiles a `DESIGN-QUESTION-*` ID under `Blocking findings:` to block `present-plan` and force Round 3). Moreover, Delta `readiness-reviewer` briefings pass full PRD/Spec paths without binding the exact `git diff <prevSourcesCommit>..HEAD`, forcing full-document re-reads in Rounds 2–3.
   - **Final Documentation Review (`skills/reader-review/SKILL.md:17-23`):** Round 2 runs a fresh **two-stage** (Phase 1 -> Phase 2) review over the **complete frozen document set** even when Round 1 only required localized paragraph edits.

---

## 4. Planned Candidate 37 Architecture Slices (Quality Parity + Parallel Full / Diff-Only Delta)

### Slice 1 (`C37-AGY-CRITIC-PARITY`) — Raise Antigravity Critic & Implementation Quality to Full Parity
- **`plugins/pipeline-core/lib/agy-central-snapshot.mjs`:** Map `agents/critic.md` to `model: pro` (or role-aware `AGY_RUNNER_AGENT_MODEL_MAP` overriding `critic` to `pro` while keeping `sonnet` implementors on `flash`), ensuring Antigravity Critics run on the **Pro/Carbon/Argon review tier**, never `hydrogen` Flash, while keeping `commandExecutionPolicy: sandbox` intact.
- **`templates/prompts/critic-review.md` & `plugins/pipeline-core/lib/critic-briefing-build.mjs` (`renderEnvelope`):**
  - Replace hardcoded `≤30 tool uses` in `AGY-CRITIC-PROMPT-ENVELOPE` with dynamic `{{TOOL_BUDGET}}` (`≤${criticToolBudget(paths.length)} tool uses`, up to `85` calls).
  - Emit `review-ordinal: {{REVIEW_ORDINAL}}` and `re-critic: {{RECRITIC_RANGE}}` in the Antigravity envelope on delta rounds (`ordinal >= 2`), and sync vendored/preimage pins.
- **Goldfish test-depth guidance (`templates/prompts/goldfish-task.md` / `dispatch-briefing`):** Require per-AC positive + edge/negative assertions in slice DoD checks so multi-feature slices never ship thin smoke-only tests.

### Slice 2 (`C37-PARALLEL-FULL-SPLIT`) — Line-Aware Parallel Module Splitting in Full Round 1
- **`plugins/pipeline-core/lib/critic-split.mjs`:**
  - In Full Round 1 (`ordinal === null`), trigger module splitting not only when `remaining.length > SPLIT_MAX_CHANGED_FILES` (`18`), but ALSO when **total reviewable lines exceed `SPLIT_MAX_PART_LINES` (`3,000` LOC)** and an approved multi-module architecture plan exists (or a single directory exceeds `3,000` LOC across multiple files).
  - Lower `SPLIT_HEAVY_PART_FILES` for Round-1 module packing so `5,000–8,500`-line greenfield apps with 15–18 files split cleanly into **3–5 parallel module Critics** (high review depth in **1 parallel wall-clock wave of ~5 min**).

### Slice 3 (`C37-SURGICAL-CRITIC-DELTA`) — Diff-Hunk Sizing & Prose-Free Structural Finding Targets for Delta Critics
- **Sandbox- & contamination-safe `delta-finding-targets.json` (`prepare-dispatch.mjs critic` + `critic-briefing-build.mjs`):**
  - For `Review ordinal >= 2`, derive a machine-only, prose-free target manifest from the prior lineage record: `[{ id, severity, path, line, specAnchor }]` — **zero** narrative text, **zero** implementor prose, **zero** expected verdict (preserving strict Critic independence and sandbox rules).
  - Instruct `ordinal >= 2` Delta Critics (`templates/prompts/critic-review.md` Phase A & Phase B) to inspect **only**:
    1. `git diff <prevCandidate>..<candidate>` (exact changed hunks + immediate call-site context),
    2. whether each target `{ id, path, line, specAnchor }` is resolved by the diff, and
    3. direct regressions introduced *by the diff hunks themselves*.
  - Mechanical post-filter / lineage rule in `session-critic-finalizer`: on a valid delta round (`impactAmbiguous === false`), record per-target resolution cleanly and reject or quarantine out-of-hunk scope creep on untouched files/lines.
- **Diff-line weighting for Delta Splits (`critic-split.mjs`):**
  - On delta rounds (`ordinal >= 2`), compute path weight from **changed diff lines (`git diff --numstat`: `added + deleted`)** rather than full candidate blob lines (`pathLines`), and raise the delta file-count cap for small hunks (e.g., files with `<= 30` changed lines count fractionally toward read budget) so a 25-file / 150-line fix runs in **1 fast Delta Critic** (or 2 parallel shards if genuinely large), never 3–5 full-file shards.

### Slice 4 (`C37-DESIGN-READER-DELTA`) — Diff-Only Delta Enforcement in Design Review & Final Reader Review
- **Design Review (`plugins/pipeline-core/scripts/design-review-receipt.mjs`, `lib/design-review-report-sections.mjs`, `agents/readiness-reviewer.md`):**
  - Refuse `DESIGN-QUESTION-*` identifiers in `--open-finding` / under `Blocking findings:` (`DRR-QUESTION-NOT-BLOCKING`) so non-blocking questions never trigger an extra delta round.
  - When `--previous` is present (`kind: "delta"`), generate/pass the exact diff of PRD/Spec/companions against the previous receipt's bound source blobs so Rounds 2–3 inspect **only** open blocking IDs + changed hunks.
- **Final Documentation Review (`plugins/pipeline-core/skills/reader-review/SKILL.md` & `harness/reader-review-protocol.md`):**
  - Allow Round 2 (when Round 1 had no structural reorganization and `changedLines` is bounded) to run as a **single-stage diff-and-disposition verification** over the edited sections rather than two sequential whole-document reader subagents, while keeping `record.json` snapshot hash verification unchanged.

### Slice 5 (`C37-PARALLEL-FIXER-DISPATCH`) — Parallel Correction Waves & Reduced Orchestrator Polling
- **`prepare-dispatch.mjs` / `happy-path.md` / `implementation-continuation.md`:**
  - When a Critic round returns findings across `>= 2` disjoint architecture modules (`ADR-0114`), emit a structured `parallelFixerHint` recommending **parallel `goldfish-implementor` dispatches per module in a single turn** (reserving `goldfish-deep` strictly for cross-module redesigns; never serial `goldfish-deep` queues or single reused `followup_task` workers across unrelated modules).
  - Document a higher `wait_agent` timeout (`180–300 s`) for Codex multi-agent waves to eliminate ~30 s polling wakeups.

---

## 5. Expected Impact Across All Three Runners

| Metric | Round 7 Measured | Expected with Candidate 37 |
|---|---|---|
| **Antigravity Round-1 Review Rigor** | 1 Flash Critic (`30` calls, `4` findings) | **3–4 parallel Pro Critics** (`~60–85` calls each, full parity with Codex/Claude) |
| **Antigravity Active Delivery Time** | `~131 min` | **`~135–145 min`** *(almost unchanged wall time because Round-1 shards run in parallel!)* |
| **Codex Critic + Fix Phase** | `167 min` (4 rounds, serial `Kepler` + 170 polls) | **`~35–50 min`** (1 parallel Full wave -> parallel module fixers -> 1 single-shard Diff-Only Delta) |
| **Claude Critic + Fix Phase** | `245 min` (10 Opus Critics + 6 serial Opus `goldfish-deep`) | **`~40–60 min`** (1 parallel Opus/Sonnet Full wave -> parallel `goldfish-implementor` fixers -> 1 Diff-Only Delta) |
| **Design & Reader Review Loops** | Up to 3 Design rounds + 4 Reader subagents | **1 Full + at most 1 fast Diff-Only Delta** |

---

## 6. Pre-Edit Contract Traps for the Next Runner (Planning-First Checklist)

Before implementing Slices 1–5 in a scratch clone (`mkclone.mjs`), check these exact pins and preimages:
1. **`agents/critic.md` & `templates/prompts/critic-review.md` preimages:** Updating `critic-review.md` requires syncing `plugins/pipeline-core/templates/prompts/critic-review.md` AND checking `codex-isolated-critic-protected-preimage.v1.json` + `critic-briefing-build.test.mjs`.
2. **`agy-central-snapshot.mjs` pins:** Check `plugins/pipeline-core/lib/pins/antigravity-global-refresh-recovers-and-installs-a-runner-view.test.mjs` (`AGY_RUNNER_MODEL_MAP` assertions on lines 576–611) when routing `agents/critic.md` to `pro`.
3. **`critic-split.mjs` pins:** Run `plugins/pipeline-core/lib/critic-split.test.mjs` and `critic-course-admission.test.mjs` — `admit` deterministic rebuilds `buildCriticSplit({ root, result })`, so both `preflight` and `admit` must receive identical inputs (`ordinal` / round kind is already inside `result`!).
4. **`reader-review/SKILL.md` hash pin:** Remember `scripts/sync-reader-inputs.mjs` checks `policySha256` against `plugins/pipeline-core/skills/reader-review/SKILL.md` (`doc-reader-documentation-snapshot.mjs` `export const policySha256` — update that constant intentionally if `reader-review/SKILL.md` is edited!).
5. **Protected kernel paths:** Touching `agy-central-snapshot.mjs`, `critic-review.md`, or `doc-reader-documentation-snapshot.mjs` goes through the standard scratch-clone -> `export-held-chain.mjs` -> `rehearse.mjs` -> PO single-script apply -> autonomous `stamp-candidate.mjs` cycle.
