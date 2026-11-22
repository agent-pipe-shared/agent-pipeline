refactor(guard): split guard-maintenance-window under 1,000-line bound with dedicated kernel-path modules (C34)

- Move NEVER_LIFTABLE_KERNEL_PATHS into guard-maintenance-window-kernel-paths-a.mjs and -b.mjs and pure storage/validation helpers into guard-maintenance-window-core.mjs, bringing all four modules well under the 1,000-line bound.
- Register all three part modules in NEVER_LIFTABLE_KERNEL_PATHS and docs/guard-maintenance-window-threat-model.md (GMWKC01/GMWKC03).

AI-Assisted: true
Dispatch: stage-0 (elephant)
