refactor(layering): four large lib modules split into part files behind unchanged facades, with the kernel list, the threat model and four hand-kept fixture lists naming the new files

plan-spec-state-v2 (1,718 to 331 lines, two parts), worktree-lifecycle (2,581 to 925, three parts), session-requester-bridge (1,833 to 1,431, one part; the full split is held back by three suites that read the facade text) and project-authority (1,103 to 847, one part). Every export name, signature and behaviour is unchanged (export-surface proofs per module); declarations moved byte-identically with the existing extractor. All four files are entries of NEVER_LIFTABLE_KERNEL_PATHS, so the eight new part files join that list and are named in the threat model (case GMWKC03); the kernel-closure suite reports the same eight base violations as before. Four suites that list the plugin lib closure by hand (scoped-verify-registration, windows-assurance-verify-registration, check-verify-suite-registration, project-onboarding-v3) name the new parts. This is a protected-route change that the PO applies as the human operator.

AI-Assisted: true
Dispatch: stage-0 (elephant)
