fix(docs,routing,gates): sync ADR-0116 index, trim start skill budgets and align C34-G4M/C34-SIG/gitleaks tests

- Add ADR-0116 row to the English index table in `docs/adr/README.md` (`check-adr-consistency-tests`).
- Trim redundant prose in `plugins/pipeline-core/skills/pipeline-start/SKILL.md` (`<= 18,500` chars) and `references/happy-path.md` (`<= 32,768` B) while keeping every required marker and command.
- Align Antigravity V3 `duty.implement` (`gemini-4-hydrogen-high` / `high` from `C34-G4M`) across `model-role-dispatch-select.test.mjs`, `goldfish-antigravity-host.test.mjs`, `elephant-implementation-dispatch.test.mjs` and `agy-session-dispatch.test.mjs`.
- Match `Signing line for the PO` after the `C34-SIG` `signaturePurpose` prefix in `critical-human-proof-gate.test.mjs`.
- Account for C33's repo-root `sourcegraph-access-token` held-patch git-index-header allowlist stanza in `domain-scanner-findings-need-reproduction-before-remedy.test.mjs`.

AI-Assisted: true
Dispatch: stage-0 (elephant)
