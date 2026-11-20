refactor(onboarding): the session-cleanup block moves out of onboarding-continuity into five lib files behind the unchanged facade, and the kernel list and threat model name the new files

The 150 exports of lib/onboarding-continuity.mjs are re-exported unchanged, 577 declarations moved byte-identically, no import cycle; the file drops from 13,238 to 10,104 lines. The file is an entry of NEVER_LIFTABLE_KERNEL_PATHS, so the five new files it imports join that list and docs/guard-maintenance-window-threat-model.md names each of them (case GMWKC03). This is a protected-route change: the PO applies it as the human operator. The kernel-closure suite reports the same eight base violations as before, none from this change.

AI-Assisted: true
Dispatch: stage-0 (elephant)
