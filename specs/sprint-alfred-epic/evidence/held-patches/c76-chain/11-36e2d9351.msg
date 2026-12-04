fix(verify): C76 FV-A the C75 Full Verify code and pin reds are fixed

- stdin is closed at the new synchronous spawns in onboarding-init.mjs,
  native-goldfish-host-state-part-3.mjs and run-audit-manifest.mjs, and the
  onboarding-init baseline drops from 1 to 0 (FV75-1).
- The async-pass scanner pin exempts, with a comment, exactly the two lazy
  dynamic imports that toolchain-preflight.mjs gained in C75 (FV75-2).
- happy-path.md goes from 34281 B to 32720 B, under its 32768 B bound:
  sections 5 and 6 moved verbatim to the new references/release.md, and
  pointers stay in place (FV75-3).
- VCR01 restates ten measured counts, each in its own commented hunk
  (FV75-4).

AI-Assisted: true
Dispatch: C76-FV-A-THE-C75-FULL-VERIFY-CODE-AND-PIN-REDS-ARE-FIXED (goldfish)
