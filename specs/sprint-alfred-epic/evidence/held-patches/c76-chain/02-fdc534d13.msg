fix(governance): C76 CI-A2 the governance-store fixtures are physical and the restricted-store containment is canonical

- The restricted-store containment compares canonical forms: the native
  realpath of the nearest existing ancestor plus the missing segments, case-
  and separator-folded on win32. A symlink alias, a symlinked ancestor or an
  8.3 spelling no longer bypasses "outside the repository" (CI-G8). The
  symlink-ancestry refusal now runs before the directory is created.
- The governance-store fixtures take the physical temp root, and the binding
  fixture hardens the agent-pipeline root as production does (CI-G1, CI-G7).

AI-Assisted: true
Dispatch: C76-CI-A2-THE-GOVERNANCE-STORE-FIXTURES-ARE-PHYSICAL-AND-THE-RESTRICTED-STORE-CONTAINMENT-IS-CANONICAL (goldfish)
