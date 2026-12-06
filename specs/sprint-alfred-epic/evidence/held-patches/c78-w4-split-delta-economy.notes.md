# C78 W4-2 — Critic split 0.5x doc/map/contract line weighting & Claude R2+ delta medium effort (AC-264)

Chain order: this held patch stacks on `5a00e384c` plus C78 Wave 1–3 (`specs/sprint-alfred-epic/evidence/held-patches/c78-chain/01-c6ce418b2.patch` through `08-cb6dd3181.patch`). Apply those 8 patches in order, then `c78-w4-split-delta-economy.patch`. It does NOT apply cleanly to an unstacked `5a00e384c` checkout because W1–W3 already modified `critic-round.mjs`, `critic-round.test.mjs`, and `critic-split.test.mjs`.

Criterion binding: `AC-264` (`specs/sprint-alfred-epic/spec.md`).

## What it changes

1. **PO Decision 2A (`plugins/pipeline-core/lib/critic-split.mjs`):**
   - Exports `CRITIC_DOC_LINE_WEIGHT = 0.5` and `isCriticDocPath(path)`, which returns `true` for pure documentation/contract/architecture-map Markdown paths (`/\.md$/iu` or `/^(?:docs|architecture\/map)\//u`) while explicitly excluding code and structured data files (`/\.(?:mjs|cjs|js|jsx|ts|tsx|json|html|css|sh|ps1|py)$/iu`).
   - Updates `weigh` inside `buildCriticSplit` to weigh doc/map/contract paths via `Math.ceil(raw * CRITIC_DOC_LINE_WEIGHT)` while keeping `SPLIT_MAX_CHANGED_FILES = 18` and `SPLIT_MAX_PART_LINES = 3000` unchanged.
   - Pure JS/TS/JSON/HTML/CSS code retains `1.0x` line weighting.

2. **PO Decision 1A (`plugins/pipeline-core/lib/critic-round.mjs`):**
   - In `deriveAutoRoundInputs` (after auto-delta detection sets `out.delta = true`), sets `out.effort` only when `options.effort === undefined`:
     - `runner === "claude"`: `out.delta === true ? "medium" : "high"` (R1 full review stays `high`; R2+ delta re-critic defaults to `medium`).
     - `runner === "codex"` or `runner === "antigravity"`: `"medium"` (matching `runner-profiles-v3.json` `critic_normal`).

## Tests & Verification (run in stacked clone `scratch/clones/c78-w4-split`)

- Test-first RED evidence: `evidence/c78-w4-split-delta-economy-red-evidence.txt` (wrapped exit code `1`; 3 failing assertions before production edits).
- `plugins/pipeline-core/lib/critic-split.test.mjs`: 30/30 pass (`exit 0`; 29 existing + 1 new PO Decision 2A test covering `isCriticDocPath`, `Math.ceil` boundary, 1.0x JS code retention, and multi-module packing).
- `plugins/pipeline-core/scripts/critic-split-merge.test.mjs`: 20/20 pass (`exit 0`).
- `plugins/pipeline-core/lib/critic-round.test.mjs`: 27/27 pass (`exit 0`; `GF16-12` updated with PO Decision 1A comment for `claude` + `delta: true` -> `medium`, plus 1 new dedicated PO Decision 1A test covering Claude R1 vs R2+ auto-delta vs `confirmFullRound`, Codex/Antigravity, and explicit `effort` preservation).
- `plugins/pipeline-core/lib/critic-briefing-build.test.mjs`: 33/33 pass (`exit 0`).
- `plugins/pipeline-core/lib/guard-maintenance-window-kernel-closure.test.mjs`: 11/11 pass (`GMWKC01`..`GMWKC10`, `exit 0`).
- `scripts/post-sitting-checks.mjs --root scratch/clones/c78-w4-split`: 10/10 GREEN (`exit 0`, including `architecture-boundary` 0 findings).

## Deliberately not changed

- `runner-profiles-v3.json`, `pipeline.user.yaml`, `land-wave.mjs`, and `goldfish-host-commit-recover.mjs` (owned by sibling Wave-4 slices).
- `SPLIT_MAX_CHANGED_FILES` (`18`) and `SPLIT_MAX_PART_LINES` (`3000`).
- Protected test paths and `architecture-contract-bypass-ratchet`.
