feat(dispatch,kernel): admit parallel Correction Goldfish across disjoint modules and close GMW kernel leaves (ADR-0114, C34-F5b)

- Add `lib/correction-module-scope.mjs` and wire `parallelCorrection` / `--parallel-correction` in `lib/dispatch-briefing-build.mjs` and `scripts/dispatch-briefing.mjs` so parallel Correction Goldfish are admitted only when every path resolves to one architecture module separated from sibling modules and running dispatches (`DBG-CORRECTION-OWNERSHIP-REQUIRED`, `DBG-CORRECTION-MODULE-UNOWNED`, `DBG-CORRECTION-CROSSES-MODULES`, `DBG-CORRECTION-MODULE-OVERLAP`).
- Update `docs/operating-model.md`, `PIPELINE_FLOW.md`, role/prompt canon, and vendored copies; record ADR-0114 and classify it in `governance/observation-doc-governance.json`.
- Close `GMWKC01` / `GMWKC03` for the four leaf modules introduced in 33a/33b (`critic-po-exception.mjs`, `critic-po-exception-host.mjs`, `critic-dispatch-carry-read.mjs`, `security-remote-identity.mjs`).

AI-Assisted: true
Dispatch: stage-0 (elephant)
