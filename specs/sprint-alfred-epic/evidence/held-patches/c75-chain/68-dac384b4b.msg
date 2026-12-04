fix(guard): C75 the kernel closure stays closed after AK2 and AN

GMWKC01 found push-init.mjs (a never-liftable kernel path) importing
run-audit-manifest.mjs since AK2. The audit store resolver moves into its
own module lib/audit-store-resolve.mjs, whose only first-party import is
lib/machine-plane.mjs (no imports of its own); both become kernel paths
and the threat model lists them. run-audit-manifest.mjs re-exports the
resolver, so every other caller is unchanged.

project-onboarding-v3-c34-6.mjs (kernel, AN) imports readProjectAuthority
from its kernel source project-authority-read.mjs instead of the
re-exporting project-authority.mjs. No behaviour change.

AI-Assisted: true
Dispatch: stage-0 (elephant)
