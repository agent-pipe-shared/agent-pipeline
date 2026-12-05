# c77-w2-close — Self-healing close, Skeleton README close gate, Acceptance scope separation, and Gitattributes evidence rule (ADR-0128 Decisions 5, 6, 8; AC-264)

Slice `c77-w2-close` (item `sprint-alfred-epic.self-healing-close`), developed in `scratch/clones/c77-w2-close` at Wave 1 base `35e3e5a421992bdc44e79dff156a6704ad463465` (`7a9b46bc7` + `c77-w1-drop-proof-wait.patch`, clone HEAD `6dbc29773ae3b6cee3deb5fb4ac8989913946efd`). Held patch `c77-w2-self-healing-close.patch` touches 11 files (865 `wc -l` lines; `git apply --check` exit 0 against `7a9b46bc7`). Criterion binding: AC-264; `docs/adr/`, Spec, and TP-protected paths unchanged.

## What it changes

- **GF16-3 — Self-healing close (`ADR-0128` Decision 5):**
  - `plugins/pipeline-core/lib/close-own-output.mjs`: extended `identityDriftIn` to recognize `catalogue-source-closure` alongside `windows-native-identity-drift` (`session-authority-repair.mjs heal`), added optional `onHeal` stage hook on `withIdentityDriftHeal`, and exported `bindingHeldIn` + `withBindingHeldHeal` to automatically run `routine-repair.mjs run heal --root <root>` once on `COR-BINDING-HELD` and retry the refused step.
  - `plugins/pipeline-core/scripts/finish-feature-support.mjs`: exported `autoCommitCloseOutputs` (stages and commits written critic addenda / Pipeline-owned close outputs cleanly with explicit pathspec and clean index checks; returns `false` on refusal or missing files so callers fall back safely to `commit-required`), `autoReconcileManifestConflict` (auto-reconciles agent-runnable `FPR-MANIFEST-CONFLICT` via `feature-package-rebind-mutable` or `requiredAuthority: "agent"` `feature-package-reconcile`, never auto-reconciling PO-signed conflicts), and `runVerifyWithStaleCleanup` (holds and clears stale untracked self-produced Verify/evidence artifacts on `status: "dirty"` and retries once, restoring them if retry still reports dirty and leaving foreign dirty files untouched).
  - `plugins/pipeline-core/scripts/finish-feature.mjs` (kept at 998 lines `<= 1000`): wired `withBindingHeldHeal`, `autoCommitCloseOutputs` at `critic-addenda`, `autoReconcileManifestConflict` on `register-feature-package.mjs`, and `runVerifyWithStaleCleanup` on candidate Verify stages.
- **GF16-16 — Skeleton README close gate (`ADR-0128` Decision 6):**
  - `plugins/pipeline-core/scripts/finish-feature-support.mjs` & `finish-feature.mjs`: exported and wired `readmeSkeletonCloseGate({ root, state, rerun })`. Blocks close with `CLOSE-README-SKELETON` (stage `readme-gate`, naming required sections `How to start` and `How to test`) when `planSubmission.profile` (or `selectedProfile` / `activeFeature.profile`) is `"feature"` or `"epic"`, `AGENTS.md` asks to keep `README.md` current, and `README.md` still carries the onboarding skeleton (`Not filled yet.`). `mini` profile remains informational-only (`qualityGaps: ["README skeleton"]`).
- **GF16-21 — Structured acceptance record (`ADR-0128` Decision 8):**
  - `plugins/pipeline-core/lib/close-acceptance-record-read.mjs` & `plugins/pipeline-core/lib/close-acceptance-record.mjs`: added `normalizeVerifiedScope`, `normalizeAcceptedOpenChecks`, `isReleaseBlockingOpenCheck` (always `false`), and `renderStructuredAcceptanceLines`. Updated `renderAcceptanceSection`, `parseAcceptanceRecord`, and `isCloseWrittenAcceptanceSection` to distinguish `## Verified scope` from `## Accepted open checks (informational)` (carrying `{ id, description, owner, targetDate, informationalOnly: true, releaseBlocking: false }`) while keeping legacy callers byte-identical.
- **GF16-26 — Gitattributes linguist rule:**
  - `plugins/pipeline-core/lib/onboarding-scaffold-paths.mjs`, `project-onboarding-v3-c34-1.mjs`, `project-onboarding-v3.mjs`: exported `EVIDENCE_LINGUIST_ATTRIBUTE_LINES` and idempotent pure `appendEvidenceLinguistAttributes`, and seeded `evidence/** linguist-generated=true` and `specs/**/evidence/** linguist-generated=true` in `PROJECT_ATTRIBUTES_SEED` while keeping `REQUIRED_PROJECT_ATTRIBUTE_LINES` strictly to the D47 `text eol=lf` pair so existing owned `.gitattributes` fixtures stay unchanged.

## Tests & Verification

- **RED baseline (`evidence/c77-w2-close-red-evidence.txt`):** `node --test --test-timeout=120000 --test-name-pattern C77-W2 scratch/clones/c77-w2-close/plugins/pipeline-core/scripts/finish-feature.test.mjs scratch/clones/c77-w2-close/plugins/pipeline-core/lib/close-acceptance-record.test.mjs` exited `1` with `0` pass, `6` fail against unmodified production code.
- **GREEN on final clone HEAD `6dbc29773ae3b6cee3deb5fb4ac8989913946efd`** (all exit `0`, `0` failed, `0` skipped):
  - `plugins/pipeline-core/lib/close-acceptance-record.test.mjs` + `plugins/pipeline-core/lib/pins/the-close-runs-once-on-windows.test.mjs` + `plugins/pipeline-core/lib/close-quality-readback.test.mjs` + `plugins/pipeline-core/scripts/finish-feature.test.mjs`: `275/275` pass, exit `0`.
  - `plugins/pipeline-core/lib/project-onboarding-v3.test.mjs`: `1/1` suite pass across all 240 `POV-*` cases, exit `0`.
  - `plugins/pipeline-core/scripts/commit-msg-hook-install.test.mjs`: `54/54` pass, exit `0`.
- **Line-count pin check:** `plugins/pipeline-core/scripts/finish-feature.mjs` is `998` lines (`<= 1000`).

## Deliberately not changed / chain-integration notes

- No edits outside the 11 owned files in `c77-w2-self-healing-close.patch`; `docs/adr/`, `specs/`, and TP-protected files (`harness/scripts/verify.mjs` TP-3, `pipeline-state.test.mjs` TP-5) are untouched.
- Full repository `npm test` and unrelated sibling slices were not run in this slice.
