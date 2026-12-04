fix(guard): C75 X the onboarding first-form and writability-probe modules join the never-liftable kernel paths

scripts/onboarding-init.mjs is a kernel path and now imports
lib/onboarding-init-first-form.mjs and lib/onboarding-writability-probe.mjs, so
both join NEVER_LIFTABLE_KERNEL_PATHS and the threat model's protected-assets
list (GMWKC01/GMWKC03).

AI-Assisted: true
Dispatch: stage-0 (elephant)
